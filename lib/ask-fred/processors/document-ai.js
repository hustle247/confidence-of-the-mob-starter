import { getAskFredConfig } from '../config.js';
import { getGcpAccessToken, listObjectsByPrefix, readObject } from '../storage.js';

// Enterprise Document OCR pricing: $1.50 per 1,000 pages ($0.0015/page after 1,000 free/mo)
const DOCUMENT_AI_COST_PER_PAGE_USD = 0.0015;
export const SYNC_OCR_MAX_BYTES = 18 * 1024 * 1024;
export const SYNC_OCR_MAX_PAGES = 25;

function extractTextFromAnchor(fullText, textAnchor) {
  if (!textAnchor || !Array.isArray(textAnchor.textSegments)) return '';
  return textAnchor.textSegments
    .map((seg) => {
      const start = Number(seg.startIndex || 0);
      const end = Number(seg.endIndex || 0);
      return fullText.slice(start, end);
    })
    .join('');
}

/**
 * Parses a Document AI Document JSON object (from either :process or a :batchProcess shard)
 * into normalized Ask Fred page records.
 */
export function parseDocumentAiDocument(doc = {}, pageOffset = 0) {
  const fullText = doc.text || '';
  const rawPages = Array.isArray(doc.pages) ? doc.pages : [];

  const pages = rawPages.map((p, idx) => {
    const pageText = extractTextFromAnchor(fullText, p.layout?.textAnchor) || '';
    const tokens = Array.isArray(p.tokens) ? p.tokens : [];
    const confidences = tokens
      .map((t) => t.layout?.confidence)
      .filter((c) => typeof c === 'number');
    const avgConf = confidences.length
      ? confidences.reduce((a, b) => a + b, 0) / confidences.length
      : p.layout?.confidence ?? 0.9;

    const qualityScore = p.imageQualityScores?.qualityScore ?? 0.85;
    const wordBoxes = tokens.slice(0, 500).map((t) => ({
      text: extractTextFromAnchor(fullText, t.layout?.textAnchor).trim(),
      confidence: t.layout?.confidence ?? null,
      vertices: t.layout?.boundingPoly?.normalizedVertices || [],
    }));

    return {
      page_number: Number(p.pageNumber) || pageOffset + idx + 1,
      text: pageText.trim(),
      ocr_confidence: Number(avgConf.toFixed(4)),
      image_quality_score: Number(Number(qualityScore).toFixed(4)),
      width: p.dimension?.width || null,
      height: p.dimension?.height || null,
      rotation_degrees: 0,
      word_boxes: wordBoxes,
    };
  });

  return { pages, fullText };
}

/**
 * Sorts Document AI batch output shard paths numerically (e.g. ...-0.json, ...-1.json, ...-10.json).
 */
export function sortBatchShardPaths(paths = []) {
  const shardNum = (p) => {
    const m = String(p).match(/-(\d+)\.json$/i);
    return m ? Number(m[1]) : Number.MAX_SAFE_INTEGER;
  };
  return [...paths].sort((a, b) => {
    const diff = shardNum(a) - shardNum(b);
    return diff !== 0 ? diff : String(a).localeCompare(String(b));
  });
}

/**
 * Determines whether a document should use Google Document AI Async Batch OCR (GCS -> GCS)
 * instead of synchronous :process (which caps at 20 MB / 30 pages).
 */
export function shouldUseBatchOcr({
  buffer,
  estimatedPageCount = 1,
  gcsObjectPath = null,
  config = getAskFredConfig(),
}) {
  if (!config.providers.useGcs || !gcsObjectPath) return false;
  if (buffer && buffer.length > SYNC_OCR_MAX_BYTES) return true;
  if (Number(estimatedPageCount) > SYNC_OCR_MAX_PAGES) return true;
  return false;
}

/**
 * Runs Google Cloud Document AI Async Batch OCR (:batchProcess, GCS -> GCS).
 * Handles arbitrarily large PDFs (>20 MB, >30 pages) at the same $0.0015/page cost
 * with zero lossy compression of the archival master.
 */
export async function runBatchEnterpriseOcr({
  documentId,
  gcsObjectPath,
  mimeType,
  config = getAskFredConfig(),
  pollTimeoutMs = 240_000,
  pollIntervalMs = 3000,
}) {
  const { projectId, documentAiLocation, documentAiProcessorId, privateBucket } = config.gcp;
  const accessToken = await getGcpAccessToken(
    ['https://www.googleapis.com/auth/cloud-platform'],
    config
  );

  const runStamp = Date.now();
  const outputPrefix = `archive/${documentId || 'batch'}/ocr/batch_out/${runStamp}/`;
  const inputGcsUri = `gs://${privateBucket}/${gcsObjectPath}`;
  const outputGcsUri = `gs://${privateBucket}/${outputPrefix}`;

  const endpoint = `https://${documentAiLocation}-documentai.googleapis.com/v1/projects/${encodeURIComponent(
    projectId
  )}/locations/${encodeURIComponent(documentAiLocation)}/processors/${encodeURIComponent(
    documentAiProcessorId
  )}:batchProcess`;

  const startRes = await fetch(endpoint, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      inputDocuments: {
        gcsDocuments: {
          documents: [
            {
              gcsUri: inputGcsUri,
              mimeType,
            },
          ],
        },
      },
      documentOutputConfig: {
        gcsOutputConfig: {
          gcsUri: outputGcsUri,
        },
      },
      processOptions: {
        ocrConfig: {
          enableImageQualityScores: true,
          enableSymbol: false,
          computeStyleInfo: false,
          hints: { languageHints: ['en'] },
        },
      },
    }),
  });

  if (!startRes.ok) {
    const errBody = await startRes.text();
    throw new Error(`Document AI Batch OCR start failed (${startRes.status}): ${errBody}`);
  }

  let operation = await startRes.json();
  const operationName = operation?.name;
  if (!operationName) {
    throw new Error('Document AI Batch OCR did not return an operation name.');
  }

  const pollUrl = `https://${documentAiLocation}-documentai.googleapis.com/v1/${operationName}`;
  const deadline = Date.now() + pollTimeoutMs;

  while (!operation.done) {
    if (Date.now() > deadline) {
      throw new Error(
        `Document AI Batch OCR timed out after ${Math.round(pollTimeoutMs / 1000)}s (operation: ${operationName}). Click Reprocess to retry.`
      );
    }
    await new Promise((r) => setTimeout(r, pollIntervalMs));
    const pollRes = await fetch(pollUrl, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (!pollRes.ok) {
      const errBody = await pollRes.text();
      throw new Error(`Document AI Batch OCR poll failed (${pollRes.status}): ${errBody}`);
    }
    operation = await pollRes.json();
  }

  if (operation.error) {
    throw new Error(
      `Document AI Batch OCR failed: ${operation.error.message || JSON.stringify(operation.error)}`
    );
  }

  const statuses = operation.metadata?.individualProcessStatuses || [];
  const docStatus = statuses[0];
  if (docStatus?.status?.code && docStatus.status.code !== 0) {
    throw new Error(
      `Document AI Batch OCR document error: ${docStatus.status.message || JSON.stringify(docStatus.status)}`
    );
  }

  // Locate output JSON shards written to GCS by Document AI
  const destUri = docStatus?.outputGcsDestination || outputGcsUri;
  const bucketPrefix = `gs://${privateBucket}/`;
  const shardPrefix = destUri.startsWith(bucketPrefix)
    ? destUri.slice(bucketPrefix.length)
    : outputPrefix;

  const objects = await listObjectsByPrefix({
    prefix: shardPrefix,
    visibility: 'private',
    config,
  });
  const jsonShards = sortBatchShardPaths(
    objects
      .map((o) => o.objectPath)
      .filter((p) => p.toLowerCase().endsWith('.json'))
  );

  if (jsonShards.length === 0) {
    throw new Error(`Document AI Batch OCR completed but wrote no JSON shards under ${shardPrefix}.`);
  }

  const allPages = [];
  const fullTextParts = [];

  for (const shardPath of jsonShards) {
    const buf = await readObject({ objectPath: shardPath, visibility: 'private', config });
    const shardDoc = JSON.parse(buf.toString('utf8'));
    const parsed = parseDocumentAiDocument(shardDoc, allPages.length);
    allPages.push(...parsed.pages);
    if (parsed.fullText) fullTextParts.push(parsed.fullText);
  }

  allPages.sort((a, b) => a.page_number - b.page_number);

  return {
    provider: 'google_document_ai_batch_ocr',
    pages: allPages,
    rawJson: {
      batchOperation: operationName,
      outputPrefix: shardPrefix,
      shardCount: jsonShards.length,
      pageCount: allPages.length,
    },
    rawText: fullTextParts.join('\n\n'),
    estimatedCostUsd: Number((allPages.length * DOCUMENT_AI_COST_PER_PAGE_USD).toFixed(6)),
  };
}

/**
 * Runs Google Cloud Document AI Enterprise Document OCR (live REST v1 — automatic sync or async batch)
 * or rich deterministic mock OCR in local development mode.
 */
export async function runEnterpriseOcr({
  documentId = null,
  gcsObjectPath = null,
  buffer,
  mimeType,
  originalFilename,
  estimatedPageCount = 1,
  config = getAskFredConfig(),
}) {
  if (config.providers.useDocumentAi) {
    // Route large PDFs (>18 MB or >25 pages) directly to Async Batch OCR (GCS -> GCS)
    if (shouldUseBatchOcr({ buffer, estimatedPageCount, gcsObjectPath, config })) {
      return runBatchEnterpriseOcr({
        documentId,
        gcsObjectPath,
        mimeType,
        config,
      });
    }

    const { projectId, documentAiLocation, documentAiProcessorId } = config.gcp;
    const accessToken = await getGcpAccessToken(
      ['https://www.googleapis.com/auth/cloud-platform'],
      config
    );

    const endpoint = `https://${documentAiLocation}-documentai.googleapis.com/v1/projects/${encodeURIComponent(
      projectId
    )}/locations/${encodeURIComponent(documentAiLocation)}/processors/${encodeURIComponent(
      documentAiProcessorId
    )}:process`;

    if (buffer.length > 20 * 1024 * 1024) {
      throw new Error(
        `File is ${(buffer.length / (1024 * 1024)).toFixed(1)} MB, which exceeds synchronous 20 MB limit and GCS batch path is unavailable.`
      );
    }

    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        rawDocument: {
          content: buffer.toString('base64'),
          mimeType,
        },
        imagelessMode: true,
        processOptions: {
          ocrConfig: {
            enableImageQualityScores: true,
            enableSymbol: false,
            computeStyleInfo: false,
            hints: { languageHints: ['en'] },
          },
        },
      }),
    });

    if (!res.ok) {
      const errBody = await res.text();
      // If synchronous :process rejects due to page count or payload size, fall back automatically to Batch OCR
      if (
        res.status === 400 &&
        config.providers.useGcs &&
        gcsObjectPath &&
        /page|limit|size|exceed/i.test(errBody)
      ) {
        return runBatchEnterpriseOcr({
          documentId,
          gcsObjectPath,
          mimeType,
          config,
        });
      }
      throw new Error(`Document AI OCR failed (${res.status}): ${errBody}`);
    }

    const data = await res.json();
    const doc = data.document || {};
    const { pages, fullText } = parseDocumentAiDocument(doc, 0);

    return {
      provider: 'google_document_ai_enterprise_ocr',
      pages,
      rawJson: data,
      rawText: fullText,
      estimatedCostUsd: Number((pages.length * DOCUMENT_AI_COST_PER_PAGE_USD).toFixed(6)),
    };
  }

  // Deterministic Mock Enterprise OCR for local dev & automated tests
  const lowerName = String(originalFilename || '').toLowerCase();
  const isHandwrittenOrFaded =
    lowerName.includes('handwritten') ||
    lowerName.includes('note') ||
    lowerName.includes('faded') ||
    lowerName.includes('blur');

  const pageTotal = Math.min(Math.max(1, estimatedPageCount), 5);
  const pages = [];

  for (let i = 1; i <= pageTotal; i += 1) {
    const confidence = isHandwrittenOrFaded ? 0.74 : 0.92;
    const imageQuality = isHandwrittenOrFaded ? 0.65 : 0.88;
    const mockText = isHandwrittenOrFaded
      ? [
          `[MOCK OCR EXTRACT — LOCAL DEV MODE · PAGE ${i}]`,
          `Source Upload: ${originalFilename}`,
          `Handwritten archival scan detected (low contrast).`,
          `Date noted: circa Oct 1959 · Location: East Boston, MA.`,
          `Recorded figure: $3,200 [illegible margin note] · Ref Case #59-042.`,
          `Contact noted: 555-014-8821.`,
        ].join('\n')
      : [
          `[MOCK OCR EXTRACT — LOCAL DEV MODE · PAGE ${i}]`,
          `Source Upload: ${originalFilename}`,
          `TREASURY DEPARTMENT · INTERNAL REVENUE SERVICE · BOSTON DISTRICT`,
          `Date: May 11, 1958 · Case Reference: IRS-BOS-58-019`,
          `Standard typewritten archival document processed via local mock Document AI.`,
          `Key entities mentioned: Fred G. Pastore, Boston Intelligence Division, Post Office Square.`,
        ].join('\n');

    pages.push({
      page_number: i,
      text: mockText,
      ocr_confidence: confidence,
      image_quality_score: imageQuality,
      width: 1200,
      height: 1600,
      rotation_degrees: 0,
      word_boxes: [
        {
          text: 'BOSTON',
          confidence,
          vertices: [
            { x: 0.12, y: 0.15 },
            { x: 0.25, y: 0.15 },
            { x: 0.25, y: 0.18 },
            { x: 0.12, y: 0.18 },
          ],
        },
      ],
    });
  }

  const rawText = pages.map((p) => p.text).join('\n\n--- PAGE BREAK ---\n\n');
  return {
    provider: 'mock_document_ai_enterprise_ocr',
    pages,
    rawJson: {
      mock: true,
      originalFilename,
      mimeType,
      pageCount: pages.length,
      generatedAt: new Date().toISOString(),
    },
    rawText,
    estimatedCostUsd: Number((pages.length * DOCUMENT_AI_COST_PER_PAGE_USD).toFixed(6)),
  };
}
