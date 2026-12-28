import crypto from 'crypto';
import { getArchivePaths, writeObject } from './storage.js';

/**
 * Renders a crisp archival-style SVG scan preview for synthetic/text pages
 * so the side-by-side viewer works immediately in local dev without native image libs.
 */
export function renderArchivalPageSvg({ title, pageNumber, totalPages, dateLabel, bodyText, isSynthetic = false }) {
  const esc = (s) =>
    String(s || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');

  const rawLines = String(bodyText || '')
    .split(/\r?\n/)
    .flatMap((line) => {
      const trimmed = line.trimEnd();
      if (trimmed.length <= 68) return [trimmed];
      const wrapped = [];
      let current = '';
      for (const word of trimmed.split(/\s+/)) {
        if ((current + ' ' + word).trim().length > 68) {
          wrapped.push(current.trim());
          current = word;
        } else {
          current = `${current} ${word}`;
        }
      }
      if (current.trim()) wrapped.push(current.trim());
      return wrapped;
    });

  const svgHeight = Math.max(1000, 240 + rawLines.length * 21);

  const linesSvg = rawLines
    .map(
      (line, idx) =>
        `<text x="58" y="${178 + idx * 21}" font-family="'Courier New', monospace" font-size="13.5" fill="#2b241b">${esc(line)}</text>`
    )
    .join('\n');

  const watermark = isSynthetic
    ? `<g transform="translate(380, 500) rotate(-32)" opacity="0.16">
         <rect x="-260" y="-34" width="520" height="68" fill="none" stroke="#c8372d" stroke-width="4" rx="6" />
         <text x="0" y="10" text-anchor="middle" font-family="'Courier New', monospace" font-size="24" font-weight="bold" fill="#c8372d">SYNTHETIC DEV FIXTURE</text>
       </g>`
    : '';

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 760 ${svgHeight}" width="760" height="${svgHeight}">
  <defs>
    <linearGradient id="paper" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#f1e6cc" />
      <stop offset="100%" stop-color="#e2d4b4" />
    </linearGradient>
  </defs>
  <rect width="760" height="${svgHeight}" fill="url(#paper)" />
  <rect x="28" y="28" width="704" height="${svgHeight - 56}" fill="none" stroke="#b9a886" stroke-width="1.5" />
  <text x="58" y="76" font-family="'Courier New', monospace" font-size="12" letter-spacing="2" fill="#6f6048">ASK FRED ARCHIVAL SCAN PREVIEW · PAGE ${pageNumber} OF ${totalPages}</text>
  <text x="58" y="106" font-family="Georgia, serif" font-size="19" font-weight="bold" fill="#1f1912">${esc(title.slice(0, 58))}</text>
  <text x="58" y="130" font-family="'Courier New', monospace" font-size="12" fill="#8b2d24">${esc(dateLabel || 'DATE UNVERIFIED')}</text>
  <line x1="58" y1="145" x2="702" y2="145" stroke="#a89777" stroke-width="1" />
  ${linesSvg}
  ${watermark}
  <text x="58" y="${svgHeight - 48}" font-family="'Courier New', monospace" font-size="11" fill="#7a6c55">PRESERVED ARCHIVE RENDER · ORIGINAL FILE UNMODIFIED</text>
</svg>`;
}

export async function createSyntheticSeedData(config) {
  const now = new Date().toISOString();

  const col1Id = '11111111-1111-4111-8111-111111111101';
  const col2Id = '11111111-1111-4111-8111-111111111102';

  const collections = [
    {
      id: col1Id,
      slug: 'synthetic-boston-rackets-pilot',
      name: 'Synthetic Pilot — Boston Rackets Desk',
      description:
        '[SYNTHETIC DEV FIXTURE] Sample collection for verifying upload, review, redaction, and export workflows without real historical documents.',
      is_public: false,
      sort_order: 1,
      created_at: now,
      updated_at: now,
    },
    {
      id: col2Id,
      slug: 'synthetic-field-notes-ocr-stress',
      name: 'Synthetic Pilot — Difficult OCR & Handwriting',
      description:
        '[SYNTHETIC DEV FIXTURE] Sample collection demonstrating low-confidence OCR, Gemini Vision discrepancy flags, and PII redaction.',
      is_public: false,
      sort_order: 2,
      created_at: now,
      updated_at: now,
    },
  ];

  // Fixture 1: Approved & Published Synthetic Memo (2 pages)
  const doc1Id = '22222222-2222-4222-8222-222222222201';
  const doc1Paths = getArchivePaths(doc1Id, '.txt');
  const doc1Page1Text = [
    '[SYNTHETIC TEST FIXTURE — NOT AN AUTHENTIC HISTORICAL RECORD]',
    'TREASURY DEPARTMENT - INTERNAL REVENUE SERVICE',
    'BOSTON DISTRICT - INTELLIGENCE DIVISION',
    'MEMORANDUM · OCTOBER 30, 1959',
    'CASE FILE: SYN-59-014',
    '',
    'TO: Chief, Intelligence Division, Boston, Massachusetts',
    'FROM: Supervisory Agent F. Pastore (Synthetic Fixture)',
    'SUBJECT: Synthetic Field Coordination Summary — Harbor District',
    '',
    '1. At 14:15 hours, federal investigators executed coordinated inspections across',
    '   two storefronts near Maverick Square in East Boston.',
    '2. Ledger tally sheets indicated approximately $14,250 in weekly wagering slips.',
    '3. Local witnesses identified "Al V." (alias listed as "Alfonso V.") on site;',
    '   positive identification remains unverified pending fingerprint comparison.',
  ].join('\n');

  const doc1Page2Text = [
    '[SYNTHETIC TEST FIXTURE — NOT AN AUTHENTIC HISTORICAL RECORD]',
    'PAGE 2 — CONTINUATION OF CASE FILE SYN-59-014',
    '',
    '4. All seized records were sealed in numbered canvas pouches and logged into',
    '   Treasury vault custody at Post Office Square, Boston.',
    '5. Recommendation: Coordinate follow-up net-worth review with Special Agents',
    '   assigned to the New England Task Group prior to grand jury referral.',
  ].join('\n');

  const doc1RawBuffer = Buffer.from(`${doc1Page1Text}\n\f\n${doc1Page2Text}`, 'utf8');
  const doc1Sha = crypto.createHash('sha256').update(doc1RawBuffer).digest('hex');

  // Fixture 2: Awaiting Review with Low Confidence OCR + Vision Discrepancies + Sensitivity Flag
  const doc2Id = '22222222-2222-4222-8222-222222222202';
  const doc2Paths = getArchivePaths(doc2Id, '.txt');
  const doc2RawOcr = [
    '[SYNTHETIC TEST FIXTURE — NOT AN AUTHENTIC HISTORICAL RECORD]',
    'Handwritten Field Note (Faded Pencil) — circa Nov 1959',
    'Met informant near 412 Hanover St, North End.',
    'Mentioned payout of $4,800 to "S. Bartolo" or "S. Barlolo" [illegible].',
    'Callback listed: 555-019-4482 (home residence of witness J. Doe, 18 Cedar Ave).',
    'Cross-check with Case #59-108 before filing report.',
  ].join('\n');

  const doc2VisionText = [
    '[SYNTHETIC TEST FIXTURE — NOT AN AUTHENTIC HISTORICAL RECORD]',
    'Handwritten Field Note (Faded Pencil) — Nov 14, 1959',
    'Met informant near 412 Hanover St, North End.',
    'Mentioned payout of $4,850 to "S. Bartolo" [margin note partially torn].',
    'Callback listed: 555-019-4482 (home residence of witness J. Doe, 18 Cedar Ave).',
    'Cross-check with Case #59-108 before filing report.',
  ].join('\n');

  const doc2RawBuffer = Buffer.from(doc2RawOcr, 'utf8');
  const doc2Sha = crypto.createHash('sha256').update(doc2RawBuffer).digest('hex');

  // Fixture 3: Failed OCR Job (Retryable)
  const doc3Id = '22222222-2222-4222-8222-222222222203';
  const doc3Paths = getArchivePaths(doc3Id, '.txt');
  const doc3RawText = [
    '[SYNTHETIC TEST FIXTURE — NOT AN AUTHENTIC HISTORICAL RECORD]',
    'BOSTON DAILY CHRONICLE (SYNTHETIC CLIPPING) — APRIL 1961',
    'FEDERAL AGENTS QUESTION LOCAL OFFICIALS AFTER WIRE ROOM SWEEP',
    'Column 1: Treasury officials declined comment on whether new subpoenas would be issued.',
    'Column 2: Reporters noted conflicting accounts over who authorized the late-night sweep.',
  ].join('\n');
  const doc3RawBuffer = Buffer.from(doc3RawText, 'utf8');
  const doc3Sha = crypto.createHash('sha256').update(doc3RawBuffer).digest('hex');

  // Write local mock storage files so previews & ZIP exports work immediately
  await writeObject({
    objectPath: doc1Paths.original,
    buffer: doc1RawBuffer,
    contentType: 'text/plain',
    visibility: 'private',
    allowOverwrite: true,
    config,
  });
  await writeObject({
    objectPath: doc1Paths.pageImage(1, 'svg'),
    buffer: Buffer.from(
      renderArchivalPageSvg({
        title: '[SYNTHETIC] Harbor District Coordination Memo',
        pageNumber: 1,
        totalPages: 2,
        dateLabel: 'OCTOBER 30, 1959',
        bodyText: doc1Page1Text,
        isSynthetic: true,
      })
    ),
    contentType: 'image/svg+xml',
    visibility: 'private',
    allowOverwrite: true,
    config,
  });
  await writeObject({
    objectPath: doc1Paths.pageImage(2, 'svg'),
    buffer: Buffer.from(
      renderArchivalPageSvg({
        title: '[SYNTHETIC] Harbor District Coordination Memo',
        pageNumber: 2,
        totalPages: 2,
        dateLabel: 'OCTOBER 30, 1959',
        bodyText: doc1Page2Text,
        isSynthetic: true,
      })
    ),
    contentType: 'image/svg+xml',
    visibility: 'private',
    allowOverwrite: true,
    config,
  });
  await writeObject({
    objectPath: doc1Paths.ocrRawTxt,
    buffer: doc1RawBuffer,
    contentType: 'text/plain',
    visibility: 'private',
    allowOverwrite: true,
    config,
  });
  await writeObject({
    objectPath: doc1Paths.reviewedMarkdown,
    buffer: Buffer.from(`# [SYNTHETIC] Harbor District Coordination Memo\n\n## Page 1\n\n${doc1Page1Text}\n\n## Page 2\n\n${doc1Page2Text}`, 'utf8'),
    contentType: 'text/markdown',
    visibility: 'private',
    allowOverwrite: true,
    config,
  });
  await writeObject({
    objectPath: doc1Paths.publicApprovedText,
    buffer: doc1RawBuffer,
    contentType: 'text/plain',
    visibility: 'public',
    allowOverwrite: true,
    config,
  });

  await writeObject({
    objectPath: doc2Paths.original,
    buffer: doc2RawBuffer,
    contentType: 'text/plain',
    visibility: 'private',
    allowOverwrite: true,
    config,
  });
  await writeObject({
    objectPath: doc2Paths.pageImage(1, 'svg'),
    buffer: Buffer.from(
      renderArchivalPageSvg({
        title: '[SYNTHETIC] Handwritten North End Field Note',
        pageNumber: 1,
        totalPages: 1,
        dateLabel: 'CIRCA NOV 1959',
        bodyText: doc2RawOcr,
        isSynthetic: true,
      })
    ),
    contentType: 'image/svg+xml',
    visibility: 'private',
    allowOverwrite: true,
    config,
  });
  await writeObject({
    objectPath: doc2Paths.ocrRawTxt,
    buffer: doc2RawBuffer,
    contentType: 'text/plain',
    visibility: 'private',
    allowOverwrite: true,
    config,
  });

  await writeObject({
    objectPath: doc3Paths.original,
    buffer: doc3RawBuffer,
    contentType: 'text/plain',
    visibility: 'private',
    allowOverwrite: true,
    config,
  });

  const documents = [
    {
      id: doc1Id,
      original_filename: 'SYNTHETIC_001_harbor_district_memo_1959-10-30.txt',
      display_title: '[SYNTHETIC] Harbor District Field Coordination Memorandum',
      description:
        'Synthetic test memorandum demonstrating an approved, multi-page IRS intelligence memo with native text extraction and published derivatives.',
      document_type: 'investigative_report',
      source_classification: 'government_record',
      collection_id: col1Id,
      document_date_raw: 'October 30, 1959',
      document_date_start: '1959-10-30',
      document_date_end: '1959-10-30',
      date_precision: 'exact',
      page_count: 2,
      mime_type: 'text/plain',
      file_extension: '.txt',
      file_size_bytes: doc1RawBuffer.length,
      storage_bucket: 'local-archive-private',
      storage_prefix: doc1Paths.prefix,
      original_storage_path: doc1Paths.original,
      public_storage_prefix: `${doc1Paths.prefix}/public`,
      sha256_checksum: doc1Sha,
      is_duplicate: false,
      duplicate_of_document_id: null,
      ocr_status: 'native_extracted',
      ocr_confidence_avg: 0.99,
      ocr_quality_metrics: { source: 'native_text', avg_confidence: 0.99, pages_flagged_for_vision: 0 },
      review_status: 'approved',
      publication_status: 'published',
      indexing_status: 'pending_index',
      access_level: 'public',
      provider_index_ids: {},
      extracted_metadata: {
        people: ['F. Pastore', 'Al V.'],
        aliases: ['Alfonso V.'],
        organizations: ['Internal Revenue Service', 'Treasury Department', 'New England Task Group'],
        locations: ['Boston, Massachusetts', 'East Boston', 'Maverick Square', 'Post Office Square'],
        addresses: [],
        case_numbers: ['SYN-59-014'],
        dollar_amounts: ['$14,250'],
      },
      inferred_metadata: {
        suggested_title: '[SYNTHETIC] Harbor District Field Coordination Memorandum',
        suggested_document_type: 'investigative_report',
        suggested_source_classification: 'government_record',
        events: ['Harbor District Coordinated Inspection'],
        keywords: ['wagering slips', 'East Boston', 'net-worth review', 'Treasury'],
        short_summary:
          'Synthetic IRS intelligence memorandum describing an October 1959 East Boston inspection and vault custody of wagering slips.',
      },
      approved_metadata: {
        people: ['F. Pastore', 'Al V.'],
        aliases: ['Alfonso V.'],
        organizations: ['Internal Revenue Service', 'Treasury Department'],
        locations: ['Boston, Massachusetts', 'East Boston', 'Maverick Square'],
        events: ['Harbor District Coordinated Inspection'],
        keywords: ['wagering slips', 'East Boston', 'net-worth review'],
        short_summary:
          'Synthetic IRS intelligence memorandum describing an October 1959 East Boston inspection and vault custody of wagering slips.',
      },
      sensitivity_flags: [],
      redaction_applied: false,
      is_synthetic: true,
      version_number: 2,
      estimated_processing_cost_usd: 0.0004,
      uploaded_by: 'admin@confidenceofthemob.com',
      reviewed_by: 'admin@confidenceofthemob.com',
      reviewed_at: now,
      published_at: now,
      created_at: now,
      updated_at: now,
    },
    {
      id: doc2Id,
      original_filename: 'SYNTHETIC_002_north_end_handwritten_note_1959.txt',
      display_title: '[SYNTHETIC] North End Handwritten Informant Field Note',
      description:
        'Synthetic test fixture with low OCR confidence, Gemini Vision discrepancies (date, dollar amount, spelling), and flagged witness PII requiring redaction before publishing.',
      document_type: 'handwritten_note',
      source_classification: 'firsthand_account',
      collection_id: col2Id,
      document_date_raw: 'circa Nov 1959',
      document_date_start: '1959-11-01',
      document_date_end: '1959-11-30',
      date_precision: 'month',
      page_count: 1,
      mime_type: 'text/plain',
      file_extension: '.txt',
      file_size_bytes: doc2RawBuffer.length,
      storage_bucket: 'local-archive-private',
      storage_prefix: doc2Paths.prefix,
      original_storage_path: doc2Paths.original,
      public_storage_prefix: null,
      sha256_checksum: doc2Sha,
      is_duplicate: false,
      duplicate_of_document_id: null,
      ocr_status: 'completed',
      ocr_confidence_avg: 0.72,
      ocr_quality_metrics: {
        source: 'mock_document_ai',
        avg_confidence: 0.72,
        image_quality_avg: 0.64,
        pages_flagged_for_vision: 1,
      },
      review_status: 'needs_attention',
      publication_status: 'private',
      indexing_status: 'not_indexed',
      access_level: 'private',
      provider_index_ids: {},
      extracted_metadata: {
        people: ['S. Bartolo', 'J. Doe'],
        aliases: [],
        organizations: [],
        locations: ['North End'],
        addresses: ['412 Hanover St', '18 Cedar Ave'],
        case_numbers: ['59-108'],
        dollar_amounts: ['$4,800'],
      },
      inferred_metadata: {
        suggested_title: '[SYNTHETIC] North End Handwritten Informant Field Note',
        suggested_document_type: 'handwritten_note',
        suggested_source_classification: 'firsthand_account',
        events: ['Informant Meeting on Hanover Street'],
        keywords: ['informant', 'North End', 'payout', 'handwritten'],
        short_summary:
          'Synthetic faded pencil field note referencing an informant meeting on Hanover Street and a disputed payout amount.',
      },
      approved_metadata: {},
      sensitivity_flags: [
        { type: 'telephone_number', value: '555-019-4482', severity: 'high', note: 'Telephone number detected — review for living-person privacy.' },
        { type: 'home_address', value: '18 Cedar Ave', severity: 'high', note: 'Witness residential address detected — consider redaction.' },
      ],
      redaction_applied: false,
      is_synthetic: true,
      version_number: 1,
      estimated_processing_cost_usd: 0.0085,
      uploaded_by: 'admin@confidenceofthemob.com',
      reviewed_by: null,
      reviewed_at: null,
      published_at: null,
      created_at: now,
      updated_at: now,
    },
    {
      id: doc3Id,
      original_filename: 'SYNTHETIC_003_chronicle_clipping_1961-04.txt',
      display_title: '[SYNTHETIC] Boston Daily Chronicle Wire Room Clipping',
      description:
        'Synthetic test fixture showing a failed processing job ready for one-click retry from the admin dashboard.',
      document_type: 'newspaper_clipping',
      source_classification: 'contemporary_newspaper',
      collection_id: col1Id,
      document_date_raw: 'April 1961',
      document_date_start: '1961-04-01',
      document_date_end: '1961-04-30',
      date_precision: 'month',
      page_count: 0,
      mime_type: 'text/plain',
      file_extension: '.txt',
      file_size_bytes: doc3RawBuffer.length,
      storage_bucket: 'local-archive-private',
      storage_prefix: doc3Paths.prefix,
      original_storage_path: doc3Paths.original,
      public_storage_prefix: null,
      sha256_checksum: doc3Sha,
      is_duplicate: false,
      duplicate_of_document_id: null,
      ocr_status: 'failed',
      ocr_confidence_avg: null,
      ocr_quality_metrics: {},
      review_status: 'pending_review',
      publication_status: 'private',
      indexing_status: 'not_indexed',
      access_level: 'private',
      provider_index_ids: {},
      extracted_metadata: {},
      inferred_metadata: {},
      approved_metadata: {},
      sensitivity_flags: [],
      redaction_applied: false,
      is_synthetic: true,
      version_number: 1,
      estimated_processing_cost_usd: 0,
      uploaded_by: 'admin@confidenceofthemob.com',
      reviewed_by: null,
      reviewed_at: null,
      published_at: null,
      created_at: now,
      updated_at: now,
    },
  ];

  const document_pages = [
    {
      id: '33333333-3333-4333-8333-333333333301',
      document_id: doc1Id,
      page_number: 1,
      storage_image_path: doc1Paths.pageImage(1, 'svg'),
      public_image_path: doc1Paths.pageImage(1, 'svg'),
      width: 760,
      height: 1000,
      rotation_degrees: 0,
      raw_ocr_text: doc1Page1Text,
      raw_ocr_json_path: doc1Paths.ocrRawJson,
      ocr_confidence: 0.99,
      image_quality_score: 0.98,
      word_boxes: [],
      vision_review_required: false,
      vision_transcription_text: null,
      vision_discrepancies: [],
      approved_transcription: doc1Page1Text,
      redactions: [],
      is_published: true,
      created_at: now,
      updated_at: now,
    },
    {
      id: '33333333-3333-4333-8333-333333333302',
      document_id: doc1Id,
      page_number: 2,
      storage_image_path: doc1Paths.pageImage(2, 'svg'),
      public_image_path: doc1Paths.pageImage(2, 'svg'),
      width: 760,
      height: 1000,
      rotation_degrees: 0,
      raw_ocr_text: doc1Page2Text,
      raw_ocr_json_path: doc1Paths.ocrRawJson,
      ocr_confidence: 0.99,
      image_quality_score: 0.98,
      word_boxes: [],
      vision_review_required: false,
      vision_transcription_text: null,
      vision_discrepancies: [],
      approved_transcription: doc1Page2Text,
      redactions: [],
      is_published: true,
      created_at: now,
      updated_at: now,
    },
    {
      id: '33333333-3333-4333-8333-333333333303',
      document_id: doc2Id,
      page_number: 1,
      storage_image_path: doc2Paths.pageImage(1, 'svg'),
      public_image_path: null,
      width: 760,
      height: 1000,
      rotation_degrees: 0,
      raw_ocr_text: doc2RawOcr,
      raw_ocr_json_path: doc2Paths.ocrRawJson,
      ocr_confidence: 0.72,
      image_quality_score: 0.64,
      word_boxes: [],
      vision_review_required: true,
      vision_transcription_text: doc2VisionText,
      vision_discrepancies: [
        {
          category: 'date',
          ocr_value: 'circa Nov 1959',
          vision_value: 'Nov 14, 1959',
          note: 'Gemini Vision detected a specific day numeral ("14") in the faded header.',
        },
        {
          category: 'dollar_amount',
          ocr_value: '$4,800',
          vision_value: '$4,850',
          note: 'Dollar amount differs between OCR ($4,800) and Vision review ($4,850) — verify scan.',
        },
        {
          category: 'name',
          ocr_value: 'S. Bartolo / S. Barlolo',
          vision_value: 'S. Bartolo',
          note: 'OCR had low confidence on surname characters.',
        },
        {
          category: 'illegible_passage',
          ocr_value: '[illegible]',
          vision_value: '[margin note partially torn]',
          note: 'Margin annotation is partially obscured.',
        },
      ],
      approved_transcription: doc2RawOcr,
      redactions: [],
      is_published: false,
      created_at: now,
      updated_at: now,
    },
  ];

  const processing_jobs = [
    {
      id: '44444444-4444-4444-8444-444444444401',
      document_id: doc1Id,
      idempotency_key: `seed-${doc1Id}`,
      job_type: 'full_ingest',
      status: 'succeeded',
      current_stage: 'completed',
      attempt_count: 1,
      max_attempts: 3,
      next_retry_at: null,
      last_error: null,
      worker_id: 'local-seed',
      cost_estimate_usd: 0.0004,
      payload: {},
      result: { pages_processed: 2, ocr_skipped_native: true },
      started_at: now,
      completed_at: now,
      created_at: now,
      updated_at: now,
    },
    {
      id: '44444444-4444-4444-8444-444444444402',
      document_id: doc2Id,
      idempotency_key: `seed-${doc2Id}`,
      job_type: 'full_ingest',
      status: 'succeeded',
      current_stage: 'awaiting_human_review',
      attempt_count: 1,
      max_attempts: 3,
      next_retry_at: null,
      last_error: null,
      worker_id: 'local-seed',
      cost_estimate_usd: 0.0085,
      payload: {},
      result: { pages_processed: 1, vision_review_triggered: true, discrepancies_found: 4 },
      started_at: now,
      completed_at: now,
      created_at: now,
      updated_at: now,
    },
    {
      id: '44444444-4444-4444-8444-444444444403',
      document_id: doc3Id,
      idempotency_key: `seed-${doc3Id}`,
      job_type: 'full_ingest',
      status: 'failed',
      current_stage: 'ocr_extraction',
      attempt_count: 3,
      max_attempts: 3,
      next_retry_at: null,
      last_error: 'Simulated transient OCR provider timeout (click Retry to run successfully).',
      worker_id: 'local-seed',
      cost_estimate_usd: 0,
      payload: {},
      result: {},
      started_at: now,
      completed_at: null,
      created_at: now,
      updated_at: now,
    },
  ];

  const processing_events = [
    {
      id: crypto.randomUUID(),
      job_id: processing_jobs[0].id,
      document_id: doc1Id,
      stage: 'completed',
      level: 'info',
      message: 'Native text extracted (2 pages). Approved & published synthetic fixture.',
      details: { synthetic: true },
      created_at: now,
    },
    {
      id: crypto.randomUUID(),
      job_id: processing_jobs[1].id,
      document_id: doc2Id,
      stage: 'vision_review',
      level: 'warn',
      message: 'Low OCR confidence (0.72). Gemini Vision secondary review flagged 4 discrepancies and 2 PII alerts.',
      details: { synthetic: true },
      created_at: now,
    },
    {
      id: crypto.randomUUID(),
      job_id: processing_jobs[2].id,
      document_id: doc3Id,
      stage: 'ocr_extraction',
      level: 'error',
      message: 'Simulated OCR timeout after 3 attempts. Click Retry to process.',
      details: { synthetic: true },
      created_at: now,
    },
  ];

  return {
    schema_version: 1,
    document_collections: collections,
    documents,
    document_pages,
    document_versions: [
      {
        id: crypto.randomUUID(),
        document_id: doc1Id,
        version_number: 1,
        change_summary: 'Initial synthetic seed publication',
        approved_metadata_snapshot: documents[0].approved_metadata,
        pages_snapshot: [
          { page_number: 1, approved_transcription: doc1Page1Text, is_published: true },
          { page_number: 2, approved_transcription: doc1Page2Text, is_published: true },
        ],
        redactions_snapshot: [],
        created_by: 'admin@confidenceofthemob.com',
        created_at: now,
      },
    ],
    processing_jobs,
    processing_events,
    entities: [],
    entity_aliases: [],
    entity_mentions: [],
    document_relationships: [],
    search_index_records: [],
    access_entitlements: [],
    audit_logs: [
      {
        id: crypto.randomUUID(),
        actor_email: 'system@confidenceofthemob.com',
        action: 'seed_synthetic_fixtures',
        resource_type: 'archive',
        resource_id: null,
        details: { count: documents.length },
        ip_address: '127.0.0.1',
        created_at: now,
      },
    ],
  };
}
