import { GoogleGenAI } from '@google/genai';
import { getAskFredConfig } from '../config.js';

const PATTERN_CHECKS = [
  { category: 'dollar_amount', regex: /\$[\d,]+(?:\.\d{2})?/g },
  {
    category: 'date',
    regex: /\b(?:(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)[a-z]*\.?\s+\d{1,2},?\s+\d{4}|\d{1,2}\/\d{1,2}\/\d{2,4}|\b19\d{2}\b)/gi,
  },
  { category: 'telephone_number', regex: /\b(?:\+?1[-.\s]?)?\(?\d{3}\)?[-.\s]\d{3}[-.\s]\d{4}\b/g },
  { category: 'case_number', regex: /\b(?:Case\s*(?:#|No\.?|File)?\s*[A-Z0-9-]+|IRS-[A-Z0-9-]+|SYN-\d{2}-\d{3})\b/gi },
  { category: 'address', regex: /\b\d{1,5}\s+[A-Z][a-z]+(?:\s+[A-Z][a-z]+)*\s+(?:St\.?|Street|Ave\.?|Avenue|Rd\.?|Road|Sq\.?|Square|Blvd\.?)\b/g },
  { category: 'illegible_passage', regex: /\[(?:illegible|unclear|torn|obscured)[^\]]*\]/gi },
];

/**
 * Compares primary OCR transcription against secondary Gemini Vision transcription
 * and flags structured discrepancies without overwriting historical text.
 */
export function detectDiscrepancies(ocrText, visionText) {
  const discrepancies = [];
  const rawOcr = String(ocrText || '');
  const rawVision = String(visionText || '');

  if (!rawVision || rawOcr.trim() === rawVision.trim()) {
    return discrepancies;
  }

  for (const { category, regex } of PATTERN_CHECKS) {
    const ocrMatches = Array.from(new Set((rawOcr.match(regex) || []).map((s) => s.trim())));
    const visionMatches = Array.from(new Set((rawVision.match(regex) || []).map((s) => s.trim())));

    const ocrSet = new Set(ocrMatches.map((s) => s.toLowerCase()));
    const visionSet = new Set(visionMatches.map((s) => s.toLowerCase()));

    const onlyInOcr = ocrMatches.filter((m) => !visionSet.has(m.toLowerCase()));
    const onlyInVision = visionMatches.filter((m) => !ocrSet.has(m.toLowerCase()));

    if (onlyInOcr.length > 0 || onlyInVision.length > 0) {
      discrepancies.push({
        category,
        ocr_value: onlyInOcr.join(', ') || '(none)',
        vision_value: onlyInVision.join(', ') || '(none)',
        note: `Discrepancy detected in ${category.replace(/_/g, ' ')} between OCR and Gemini Vision — verify against original scan.`,
      });
    }
  }

  // Proper-name comparison heuristic (capitalized multi-word phrases)
  const nameRegex = /\b[A-Z]\.?\s+[A-Z][a-z]{2,}\b|\b[A-Z][a-z]{2,}\s+[A-Z][a-z]{2,}\b/g;
  const ocrNames = Array.from(new Set(rawOcr.match(nameRegex) || []));
  const visionNames = Array.from(new Set(rawVision.match(nameRegex) || []));
  const ocrNameLower = new Set(ocrNames.map((n) => n.toLowerCase()));
  const visionNameLower = new Set(visionNames.map((n) => n.toLowerCase()));
  const diffOcrNames = ocrNames.filter((n) => !visionNameLower.has(n.toLowerCase()));
  const diffVisionNames = visionNames.filter((n) => !ocrNameLower.has(n.toLowerCase()));

  if (diffOcrNames.length > 0 || diffVisionNames.length > 0) {
    discrepancies.push({
      category: 'name',
      ocr_value: diffOcrNames.slice(0, 5).join(', ') || '(none)',
      vision_value: diffVisionNames.slice(0, 5).join(', ') || '(none)',
      note: 'Proper name or organization wording differs between OCR and Gemini Vision.',
    });
  }

  return discrepancies;
}

export function shouldTriggerVisionReview(page, documentType, config = getAskFredConfig()) {
  if (!config.features.visionReviewEnabled) return false;
  if (documentType === 'handwritten_note') return true;
  if (typeof page.ocr_confidence === 'number' && page.ocr_confidence < config.thresholds.ocrMinConfidence) {
    return true;
  }
  if (
    typeof page.image_quality_score === 'number' &&
    page.image_quality_score < config.thresholds.imageMinQuality
  ) {
    return true;
  }
  if (/\[(?:illegible|unclear)/i.test(page.text || page.raw_ocr_text || '')) {
    return true;
  }
  return false;
}

/**
 * Runs secondary independent Gemini multimodal vision transcription for difficult pages.
 * Never replaces raw_ocr_text; returns suggested transcription + discrepancy list.
 */
export async function runSecondaryVisionReview({
  page,
  fileBuffer,
  mimeType,
  config = getAskFredConfig(),
}) {
  const ocrText = page.text || page.raw_ocr_text || '';

  // Skip inline Gemini Vision for oversized buffers (> 18 MB) since inlineData caps at 20 MB
  if (config.providers.useGemini && fileBuffer && fileBuffer.length > 18 * 1024 * 1024) {
    return {
      provider: 'skipped_oversized_file',
      visionText: null,
      discrepancies: [],
      estimatedCostUsd: 0,
    };
  }

  if (config.providers.useGemini && fileBuffer && mimeType && (mimeType.startsWith('image/') || mimeType === 'application/pdf')) {
    const ai = new GoogleGenAI({ apiKey: config.gemini.apiKey });
    const prompt = [
      'You are performing an independent historical archival transcription review.',
      'Transcribe the visible text on this document accurately without inventing missing words.',
      'Mark truly unreadable text as [illegible]. Preserve dates, dollar amounts, names, addresses, case numbers, and phone numbers verbatim.',
      'Return plain text transcription only.',
    ].join('\n');

    const response = await ai.models.generateContent({
      model: config.gemini.modelFlash,
      contents: [
        {
          role: 'user',
          parts: [
            { text: prompt },
            {
              inlineData: {
                mimeType,
                data: fileBuffer.toString('base64'),
              },
            },
          ],
        },
      ],
      config: {
        temperature: 0.1,
        maxOutputTokens: 2048,
      },
    });

    const visionText = String(response?.text || '').trim();
    const discrepancies = detectDiscrepancies(ocrText, visionText);

    return {
      provider: `gemini_vision:${config.gemini.modelFlash}`,
      visionText,
      discrepancies,
      estimatedCostUsd: 0.005,
    };
  }

  // Deterministic Mock Vision Review (local dev / testing)
  let visionText = ocrText;
  if (visionText.includes('$3,200')) {
    visionText = visionText.replace('$3,200', '$3,250');
  }
  if (visionText.includes('[illegible margin note]')) {
    visionText = visionText.replace('[illegible margin note]', '[unclear handwritten figure]');
  }
  if (visionText.includes('circa Oct 1959')) {
    visionText = visionText.replace('circa Oct 1959', 'Oct 18, 1959');
  }

  const discrepancies = detectDiscrepancies(ocrText, visionText);

  return {
    provider: 'mock_gemini_vision',
    visionText,
    discrepancies,
    estimatedCostUsd: 0.004,
  };
}
