import { getAskFredConfig } from '../config.js';
import { getGcpAccessToken } from '../storage.js';

// Enterprise Document OCR pricing: $1.50 per 1,000 pages ($0.0015/page after 1,000 free/mo)
const DOCUMENT_AI_COST_PER_PAGE_USD = 0.0015;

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
 * Runs Google Cloud Document AI Enterprise Document OCR (live REST v1)
 * or rich deterministic mock OCR in local development mode.
 */
export async function runEnterpriseOcr({
  buffer,
  mimeType,
  originalFilename,
  estimatedPageCount = 1,
  config = getAskFredConfig(),
}) {
  if (config.providers.useDocumentAi) {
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
        `File is ${(buffer.length / (1024 * 1024)).toFixed(1)} MB, which exceeds Document AI synchronous 20 MB limit. Process via async Cloud Run Job (workers/process-archive-job.js) or split into <=20 MB parts.`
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
      throw new Error(`Document AI OCR failed (${res.status}): ${errBody}`);
    }

    const data = await res.json();
    const doc = data.document || {};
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
        page_number: p.pageNumber || idx + 1,
        text: pageText.trim(),
        ocr_confidence: Number(avgConf.toFixed(4)),
        image_quality_score: Number(Number(qualityScore).toFixed(4)),
        width: p.dimension?.width || null,
        height: p.dimension?.height || null,
        rotation_degrees: 0,
        word_boxes: wordBoxes,
      };
    });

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
