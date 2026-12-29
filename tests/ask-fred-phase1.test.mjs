import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import {
  authenticateAdminCredentials,
  createAdminSessionToken,
  verifyAdminSessionToken,
} from '../lib/ask-fred/auth.js';
import {
  parseDocumentAiDocument,
  shouldUseBatchOcr,
  sortBatchShardPaths,
} from '../lib/ask-fred/processors/document-ai.js';
import { getAskFredConfig } from '../lib/ask-fred/config.js';
import {
  createDocumentRecord,
  createProcessingJob,
  getDashboardOverview,
  getDocumentById,
  listDocuments,
} from '../lib/ask-fred/db.js';
import { buildZipBuffer, exportFullArchiveZip } from '../lib/ask-fred/export.js';
import {
  computeSha256,
  validateFileContent,
  validateUploadMetadata,
} from '../lib/ask-fred/file-validation.js';
import { executeProcessingJob, saveDocumentReview } from '../lib/ask-fred/pipeline.js';
import { extractNativeText } from '../lib/ask-fred/processors/native-text.js';
import { detectDiscrepancies } from '../lib/ask-fred/processors/vision-review.js';
import {
  applyRedactionsToMetadata,
  applyRedactionsToText,
  burnRedactionsIntoPdf,
  findRedactionBoxesForPage,
} from '../lib/ask-fred/redaction.js';
import { getArchivePaths, readObject, writeOriginalImmutable } from '../lib/ask-fred/storage.js';

function createTempTestConfig() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ask-fred-test-'));
  process.env.ASK_FRED_PROVIDER_MODE = 'mock';
  process.env.ASK_FRED_LOCAL_DATA_DIR = tmpDir;
  process.env.ASK_FRED_SESSION_SECRET = 'test-secret-0123456789abcdef0123456789abcdef';
  process.env.ASK_FRED_ADMIN_EMAIL = 'admin@confidenceofthemob.com';
  process.env.ASK_FRED_ADMIN_EMAILS = 'admin@confidenceofthemob.com';
  process.env.ASK_FRED_ADMIN_PASSWORD = 'test-admin-password';
  return { config: getAskFredConfig(), tmpDir };
}

test('Admin authentication signs and verifies HMAC session tokens and rejects wrong credentials', async () => {
  const { config, tmpDir } = createTempTestConfig();
  try {
    const bad = await authenticateAdminCredentials('admin@confidenceofthemob.com', 'wrong-pass', config);
    assert.equal(bad.ok, false);

    const good = await authenticateAdminCredentials('admin@confidenceofthemob.com', 'test-admin-password', config);
    assert.equal(good.ok, true);

    const token = createAdminSessionToken({ email: good.email, provider: good.provider }, config);
    const verified = verifyAdminSessionToken(token, config);
    assert.equal(verified.email, 'admin@confidenceofthemob.com');
    assert.equal(verified.role, 'admin');

    // Tampered token must fail verification
    const tampered = `${token.slice(0, -3)}xxx`;
    assert.equal(verifyAdminSessionToken(tampered, config), null);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('File validation inspects actual magic bytes and blocks spoofed extensions', () => {
  // Reject unsupported extension
  const badExt = validateUploadMetadata({
    filename: 'malware.exe',
    fileSizeBytes: 512,
    mimeType: 'application/octet-stream',
  });
  assert.equal(badExt.ok, false);

  // Reject spoofed PDF (plain text renamed to .pdf)
  const spoofedPdf = validateFileContent(Buffer.from('Not actually a PDF', 'utf8'), '.pdf');
  assert.equal(spoofedPdf.ok, false);
  assert.match(spoofedPdf.error, /File content mismatch/);

  // Accept genuine PDF header
  const validPdf = validateFileContent(Buffer.from('%PDF-1.7\n1 0 obj\n<<>>\nendobj', 'utf8'), '.pdf');
  assert.equal(validPdf.ok, true);
  assert.equal(validPdf.detectedType, 'pdf');

  // Accept genuine PNG signature
  const pngBuf = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00]);
  const validPng = validateFileContent(pngBuf, '.png');
  assert.equal(validPng.ok, true);
  assert.equal(validPng.mimeType, 'image/png');
});

test('DOCX native text extraction parses OOXML word/document.xml without paid OCR', () => {
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
    <w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
      <w:body>
        <w:p><w:r><w:t>[SYNTHETIC] Boston Intelligence Memo - October 30, 1959</w:t></w:r></w:p>
        <w:p><w:r><w:t>Agent Fred G. Pastore reviewed East Boston records.</w:t></w:r></w:p>
      </w:body>
    </w:document>`;

  const docxBuf = buildZipBuffer([
    { name: '[Content_Types].xml', data: '<Types/>' },
    { name: 'word/document.xml', data: xml },
  ]);

  const contentCheck = validateFileContent(docxBuf, '.docx');
  assert.equal(contentCheck.ok, true);
  assert.equal(contentCheck.detectedType, 'docx');

  const extracted = extractNativeText(docxBuf, '.docx');
  assert.equal(extracted.usedNativeExtraction, true);
  assert.equal(extracted.estimatedCostUsd, 0);
  assert.match(extracted.rawText, /Boston Intelligence Memo/);
  assert.match(extracted.rawText, /Fred G\. Pastore/);
});

test('Discrepancy detector flags differing names, dates, dollar amounts, and illegible text', () => {
  const ocr = 'Meeting on Oct 12, 1959. Paid $4,800 to S. Barlolo [illegible]. Call 555-019-4482.';
  const vision = 'Meeting on Oct 14, 1959. Paid $4,850 to S. Bartolo. Call 555-019-4482.';
  const diffs = detectDiscrepancies(ocr, vision);
  const categories = new Set(diffs.map((d) => d.category));
  assert.ok(categories.has('dollar_amount'));
  assert.ok(categories.has('date'));
  assert.ok(categories.has('illegible_passage'));
  assert.ok(categories.has('name'));
});

test('Redaction engine strips sensitive values from approved text & metadata', () => {
  const original = 'Witness lives at 18 Cedar Ave, phone 555-019-4482.';
  const { text, applied } = applyRedactionsToText(original, [
    { term: '18 Cedar Ave', reason: 'Private residence' },
    { term: '555-019-4482', reason: 'Phone number' },
  ]);
  assert.equal(text, 'Witness lives at [REDACTED], phone [REDACTED].');
  assert.equal(applied.length, 2);

  const meta = applyRedactionsToMetadata(
    { addresses: ['18 Cedar Ave'], notes: 'Call 555-019-4482' },
    [{ term: '18 Cedar Ave' }, { term: '555-019-4482' }]
  );
  assert.deepEqual(meta.addresses, ['[REDACTED]']);
  assert.equal(meta.notes, 'Call [REDACTED]');
});

test('End-to-end Phase 1 pipeline: immutable original, duplicate prevention, OCR/Vision, redaction, publish, unpublish & ZIP export', async () => {
  const { config, tmpDir } = createTempTestConfig();
  try {
    // 1. Seeded overview loads cleanly
    const initialOverview = await getDashboardOverview(config);
    assert.ok(initialOverview.metrics.totalDocuments >= 3);

    // 2. Upload a synthetic scanned PNG (triggers mock Document AI + Vision review)
    const docId = crypto.randomUUID();
    const paths = getArchivePaths(docId, '.png');
    const pngPayload = Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      Buffer.from('synthetic-handwritten-scan-bytes-unique-001', 'utf8'),
    ]);

    await writeOriginalImmutable({
      objectPath: paths.original,
      buffer: pngPayload,
      contentType: 'image/png',
      config,
    });

    // Attempting to overwrite original must fail (immutability guarantee)
    await assert.rejects(
      () =>
        writeOriginalImmutable({
          objectPath: paths.original,
          buffer: pngPayload,
          contentType: 'image/png',
          config,
        }),
      /Immutable archival object already exists/
    );

    await createDocumentRecord(
      {
        id: docId,
        original_filename: 'SYNTHETIC_handwritten_field_note_1959.png',
        display_title: 'SYNTHETIC_handwritten_field_note_1959.png',
        mime_type: 'image/png',
        file_extension: '.png',
        file_size_bytes: pngPayload.length,
        storage_prefix: paths.prefix,
        original_storage_path: paths.original,
        sha256_checksum: 'pending',
        is_synthetic: true,
      },
      config
    );

    const job = await createProcessingJob(
      { document_id: docId, idempotency_key: `test-ingest-${docId}` },
      config
    );
    const runResult = await executeProcessingJob(job.id, { config });
    assert.equal(runResult.ok, true);
    assert.equal(runResult.document.publication_status, 'private'); // Always private by default
    assert.equal(runResult.document.review_status, 'needs_attention');
    assert.equal(runResult.pages.length, 1);
    assert.equal(runResult.pages[0].vision_review_required, true);
    assert.ok(runResult.pages[0].vision_discrepancies.length > 0);
    // Raw OCR must remain untouched ($3,200) while Vision suggests $3,250
    assert.match(runResult.pages[0].raw_ocr_text, /\$3,200/);
    assert.match(runResult.pages[0].vision_transcription_text, /\$3,250/);

    // 3. Uploading an exact byte duplicate skips paid OCR
    const dupDocId = crypto.randomUUID();
    const dupPaths = getArchivePaths(dupDocId, '.png');
    await writeOriginalImmutable({
      objectPath: dupPaths.original,
      buffer: pngPayload,
      contentType: 'image/png',
      config,
    });
    await createDocumentRecord(
      {
        id: dupDocId,
        original_filename: 'SYNTHETIC_duplicate_copy.png',
        display_title: 'SYNTHETIC_duplicate_copy.png',
        mime_type: 'image/png',
        file_extension: '.png',
        file_size_bytes: pngPayload.length,
        storage_prefix: dupPaths.prefix,
        original_storage_path: dupPaths.original,
        sha256_checksum: computeSha256(pngPayload),
        is_synthetic: true,
      },
      config
    );
    const dupJob = await createProcessingJob(
      { document_id: dupDocId, idempotency_key: `test-dup-${dupDocId}` },
      config
    );
    const dupRun = await executeProcessingJob(dupJob.id, { config });
    assert.equal(dupRun.duplicate, true);
    const dupDetail = await getDocumentById(dupDocId, config);
    assert.equal(dupDetail.document.is_duplicate, true);
    assert.equal(dupDetail.document.duplicate_of_document_id, docId);
    assert.equal(dupDetail.document.ocr_status, 'skipped_duplicate');

    // 4. Redact phone number and approve/publish docId — verify private raw OCR is untouched while public file is redacted
    const published = await saveDocumentReview({
      documentId: docId,
      actorEmail: 'admin@confidenceofthemob.com',
      metadataPatch: {
        display_title: '[SYNTHETIC] Verified Field Note',
        document_type: 'handwritten_note',
      },
      pageUpdates: [
        {
          id: runResult.pages[0].id,
          page_number: 1,
          approved_transcription: runResult.pages[0].raw_ocr_text,
          is_published: true,
        },
      ],
      redactionRules: [{ term: '555-014-8821', reason: 'Phone number PII' }],
      action: 'approve_publish',
      config,
    });

    assert.equal(published.document.publication_status, 'published');
    assert.equal(published.document.review_status, 'approved');
    assert.equal(published.document.redaction_applied, true);
    assert.doesNotMatch(published.pages[0].approved_transcription, /555-014-8821/);
    assert.match(published.pages[0].approved_transcription, /\[REDACTED\]/);
    // Raw OCR stays preserved
    assert.match(published.pages[0].raw_ocr_text, /555-014-8821/);

    const publicFile = await readObject({
      objectPath: paths.publicApprovedText,
      visibility: 'public',
      config,
    });
    assert.ok(publicFile);
    assert.doesNotMatch(publicFile.toString('utf8'), /555-014-8821/);

    // 5. Unpublish removes public derivatives immediately
    const unpublished = await saveDocumentReview({
      documentId: docId,
      actorEmail: 'admin@confidenceofthemob.com',
      action: 'unpublish',
      config,
    });
    assert.equal(unpublished.document.publication_status, 'unpublished');
    const removedPublicFile = await readObject({
      objectPath: paths.publicApprovedText,
      visibility: 'public',
      config,
    });
    assert.equal(removedPublicFile, null);

    // 6. Export full portable archive ZIP
    const exported = await exportFullArchiveZip(config);
    assert.ok(exported.zipBuffer.length > 500);
    // Verify PKZIP magic header PK\x03\x04
    assert.equal(exported.zipBuffer[0], 0x50);
    assert.equal(exported.zipBuffer[1], 0x4b);
    assert.ok(exported.entryCount >= 8);

    const allDocs = await listDocuments({}, config);
    assert.equal(exported.manifest.counts.documents, allDocs.length);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Document AI Async Batch OCR routing, numeric shard sorting, and multi-shard parsing', () => {
  const fakeLiveConfig = { providers: { useGcs: true } };

  // Small 2 MB, 5-page PDF uses fast synchronous OCR
  assert.equal(
    shouldUseBatchOcr({
      buffer: Buffer.alloc(1024),
      estimatedPageCount: 5,
      gcsObjectPath: 'archive/doc1/original/original.pdf',
      config: fakeLiveConfig,
    }),
    false
  );

  // Oversized (>18 MB) PDF routes automatically to Async Batch OCR
  assert.equal(
    shouldUseBatchOcr({
      buffer: { length: 24 * 1024 * 1024 },
      estimatedPageCount: 10,
      gcsObjectPath: 'archive/doc2/original/original.pdf',
      config: fakeLiveConfig,
    }),
    true
  );

  // High page count (>25 pages) routes automatically to Async Batch OCR
  assert.equal(
    shouldUseBatchOcr({
      buffer: Buffer.alloc(1024),
      estimatedPageCount: 40,
      gcsObjectPath: 'archive/doc3/original/original.pdf',
      config: fakeLiveConfig,
    }),
    true
  );

  // Shards sort numerically (0, 1, 2, ..., 10) instead of lexicographically (0, 1, 10, 2)
  const sorted = sortBatchShardPaths([
    'archive/doc/ocr/batch_out/0/doc-10.json',
    'archive/doc/ocr/batch_out/0/doc-2.json',
    'archive/doc/ocr/batch_out/0/doc-0.json',
    'archive/doc/ocr/batch_out/0/doc-1.json',
  ]);
  assert.deepEqual(sorted, [
    'archive/doc/ocr/batch_out/0/doc-0.json',
    'archive/doc/ocr/batch_out/0/doc-1.json',
    'archive/doc/ocr/batch_out/0/doc-2.json',
    'archive/doc/ocr/batch_out/0/doc-10.json',
  ]);

  // Shard document parser extracts exact page text from textAnchor segments
  const parsed = parseDocumentAiDocument({
    text: 'Page one text here.\nPage two text here.',
    pages: [
      {
        pageNumber: 1,
        layout: { textAnchor: { textSegments: [{ startIndex: '0', endIndex: '19' }] }, confidence: 0.94 },
        imageQualityScores: { qualityScore: 0.88 },
      },
      {
        pageNumber: 2,
        layout: { textAnchor: { textSegments: [{ startIndex: '20', endIndex: '39' }] }, confidence: 0.91 },
        imageQualityScores: { qualityScore: 0.85 },
      },
    ],
  });
  assert.equal(parsed.pages.length, 2);
  assert.equal(parsed.pages[0].page_number, 1);
  assert.equal(parsed.pages[0].text, 'Page one text here.');
  assert.equal(parsed.pages[1].page_number, 2);
  assert.equal(parsed.pages[1].text, 'Page two text here.');
});

test('Visual PDF redaction matches Document AI word_boxes and burns black bars into public PDF copy', async () => {
  const { PDFDocument } = await import('pdf-lib');
  const doc = await PDFDocument.create();
  doc.addPage([612, 792]);
  const rawPdf = Buffer.from(await doc.save());

  const wordBoxes = [
    { text: 'Address:', vertices: [{ x: 0.1, y: 0.2 }, { x: 0.2, y: 0.2 }, { x: 0.2, y: 0.22 }, { x: 0.1, y: 0.22 }] },
    { text: '123', vertices: [{ x: 0.21, y: 0.2 }, { x: 0.25, y: 0.2 }, { x: 0.25, y: 0.22 }, { x: 0.21, y: 0.22 }] },
    { text: 'Meridian', vertices: [{ x: 0.26, y: 0.2 }, { x: 0.36, y: 0.2 }, { x: 0.36, y: 0.22 }, { x: 0.26, y: 0.22 }] },
    { text: 'St.', vertices: [{ x: 0.37, y: 0.2 }, { x: 0.41, y: 0.2 }, { x: 0.41, y: 0.22 }, { x: 0.37, y: 0.22 }] },
  ];

  const boxes = findRedactionBoxesForPage(wordBoxes, ['123 Meridian St.']);
  assert.equal(boxes.length, 1);
  assert.ok(boxes[0].minX >= 0.2 && boxes[0].maxX >= 0.4);

  const burned = await burnRedactionsIntoPdf(
    rawPdf,
    [
      {
        page_number: 1,
        raw_ocr_text: 'Address: 123 Meridian St. Boston',
        approved_transcription: 'Address: [REDACTED] Boston',
        word_boxes: wordBoxes,
      },
    ],
    { sensitivityFlags: [{ type: 'street_address', value: '123 Meridian St.' }] }
  );

  assert.equal(burned.redactionBoxCount, 1);
  assert.equal(burned.buffer.subarray(0, 5).toString('ascii'), '%PDF-');
  assert.notEqual(burned.buffer.length, rawPdf.length);
});

test('Changing Date Precision auto-fills exact YYYY-MM-DD from document text and reformats across precisions', async () => {
  const { formatHistoricalDateForPrecision } = await import('../lib/ask-fred/date-format.js');
  const sampleText = 'WESTERN UNION TELEGRAM\nBOSTON MASS 1961 APR 13\nMessage sent on April 13, 1961.';

  // Switching from year-only "1961" to exact auto-fills 1961-04-13 from document text
  const toExact = formatHistoricalDateForPrecision({
    precision: 'exact',
    currentValue: '1961',
    docDateStart: '1961-01-01',
    docDateEnd: '1961-12-31',
    text: sampleText,
  });
  assert.equal(toExact.value, '1961-04-13');
  assert.equal(toExact.source, 'document');

  // Switching exact -> month -> year -> decade -> estimated
  const toMonth = formatHistoricalDateForPrecision({ precision: 'month', currentValue: '1961-04-13', text: sampleText });
  assert.equal(toMonth.value, '1961-04');

  const toYear = formatHistoricalDateForPrecision({ precision: 'year', currentValue: '1961-04-13', text: sampleText });
  assert.equal(toYear.value, '1961');

  const toDecade = formatHistoricalDateForPrecision({ precision: 'decade', currentValue: '1961', text: sampleText });
  assert.equal(toDecade.value, '1960s');

  const toEst = formatHistoricalDateForPrecision({ precision: 'estimated', currentValue: '1961', text: sampleText });
  assert.equal(toEst.value, 'c. 1961');

  const toUnknown = formatHistoricalDateForPrecision({ precision: 'unknown', currentValue: '1961', text: sampleText });
  assert.equal(toUnknown.value, '');
});

test('purgeDocumentStorage deletes all original, OCR, and public files for one document without touching siblings', async () => {
  const { purgeDocumentStorage, writeObject, listObjectsByPrefix } = await import('../lib/ask-fred/storage.js');
  const { tmpDir, config } = createTempTestConfig();
  try {
    const docA = '11111111-1111-1111-1111-111111111111';
    const docB = '22222222-2222-2222-2222-222222222222';

    await writeObject({ objectPath: `archive/${docA}/original/original.pdf`, buffer: Buffer.from('%PDF-1.4 A'), visibility: 'private', config });
    await writeObject({ objectPath: `archive/${docA}/ocr/raw.json`, buffer: Buffer.from('{}'), visibility: 'private', config });
    await writeObject({ objectPath: `archive/${docA}/public/approved.txt`, buffer: Buffer.from('pub A'), visibility: 'public', config });
    await writeObject({ objectPath: `archive/${docB}/original/original.pdf`, buffer: Buffer.from('%PDF-1.4 B'), visibility: 'private', config });

    const purged = await purgeDocumentStorage({ documentId: docA, storagePrefix: `archive/${docA}`, config });
    assert.equal(purged.deletedPrivateCount, 2);
    assert.equal(purged.deletedPublicCount, 1);
    assert.equal(purged.totalDeleted, 3);

    const remainingA = await listObjectsByPrefix({ prefix: `archive/${docA}/`, visibility: 'private', config });
    const remainingB = await listObjectsByPrefix({ prefix: `archive/${docB}/`, visibility: 'private', config });
    assert.equal(remainingA.length, 0);
    assert.equal(remainingB.length, 1);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
