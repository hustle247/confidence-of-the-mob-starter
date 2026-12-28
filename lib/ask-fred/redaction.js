import { PDFDocument, rgb } from 'pdf-lib';

function escapeRegExp(str) {
  return String(str).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function normalizeToken(str = '') {
  return String(str || '')
    .toLowerCase()
    .replace(/^[^a-z0-9]+|[^a-z0-9]+$/g, '');
}

/**
 * Recovers exact redacted strings for a page by combining explicit redaction rules,
 * sensitivity flags absent from approved_transcription, and [REDACTED] spans diffed
 * against immutable raw_ocr_text.
 */
export function extractRedactedTermsForPage({
  rawOcrText = '',
  approvedTranscription = '',
  redactionRules = [],
  sensitivityFlags = [],
}) {
  const terms = new Set();
  const raw = String(rawOcrText || '');
  const approved = String(approvedTranscription || '');
  const approvedLower = approved.toLowerCase();

  for (const rule of redactionRules || []) {
    const t = String(rule?.term || '').trim();
    if (t) terms.add(t);
  }

  for (const flag of sensitivityFlags || []) {
    const val = String(flag?.value || '').trim();
    if (val && raw.toLowerCase().includes(val.toLowerCase()) && !approvedLower.includes(val.toLowerCase())) {
      terms.add(val);
    }
  }

  // Diff `[REDACTED]` placeholders in approvedTranscription against rawOcrText using neighbor anchors
  if (approved.includes('[REDACTED]') && raw) {
    const parts = approved.split('[REDACTED]');
    for (let i = 0; i < parts.length - 1; i += 1) {
      const beforeWords = parts[i].trim().split(/\s+/).filter(Boolean).slice(-3).join('\\s+');
      const afterWords = parts[i + 1].trim().split(/\s+/).filter(Boolean).slice(0, 3).join('\\s+');
      if (beforeWords && afterWords) {
        const pattern = new RegExp(
          `${escapeRegExp(beforeWords).replace(/\\\\s\\\+/g, '\\s+')}\\s+(.{2,140}?)\\s+${escapeRegExp(afterWords).replace(/\\\\s\\\+/g, '\\s+')}`,
          'i'
        );
        const m = raw.match(pattern);
        if (m?.[1]?.trim()) {
          terms.add(m[1].trim());
        }
      }
    }
  }

  return Array.from(terms);
}

/**
 * Matches redacted terms against Document AI normalized word_boxes (0..1 top-left coordinates)
 * and returns union bounding boxes [{ minX, minY, maxX, maxY }] for visual black-bar redaction.
 */
export function findRedactionBoxesForPage(wordBoxes = [], terms = []) {
  if (!Array.isArray(wordBoxes) || wordBoxes.length === 0 || !Array.isArray(terms) || terms.length === 0) {
    return [];
  }

  const normalizedBoxes = wordBoxes
    .map((wb) => {
      const verts = Array.isArray(wb.vertices) ? wb.vertices : [];
      if (verts.length === 0) return null;
      const xs = verts.map((v) => Number(v.x ?? 0));
      const ys = verts.map((v) => Number(v.y ?? 0));
      return {
        token: normalizeToken(wb.text),
        minX: Math.min(...xs),
        maxX: Math.max(...xs),
        minY: Math.min(...ys),
        maxY: Math.max(...ys),
      };
    })
    .filter((b) => b && b.token);

  const boxes = [];

  for (const rawTerm of terms) {
    const termTokens = String(rawTerm || '')
      .split(/\s+/)
      .map(normalizeToken)
      .filter(Boolean);
    if (termTokens.length === 0) continue;

    for (let i = 0; i <= normalizedBoxes.length - termTokens.length; i += 1) {
      let matched = true;
      for (let j = 0; j < termTokens.length; j += 1) {
        const boxTok = normalizedBoxes[i + j].token;
        const targetTok = termTokens[j];
        if (boxTok !== targetTok && !boxTok.includes(targetTok)) {
          matched = false;
          break;
        }
      }
      if (matched) {
        // Group matched tokens by line (similar Y) so multi-line addresses get clean per-line bars
        const slice = normalizedBoxes.slice(i, i + termTokens.length);
        const lineGroups = [];
        for (const item of slice) {
          const lastGroup = lineGroups[lineGroups.length - 1];
          if (lastGroup && Math.abs(lastGroup[0].minY - item.minY) < 0.025) {
            lastGroup.push(item);
          } else {
            lineGroups.push([item]);
          }
        }
        for (const group of lineGroups) {
          boxes.push({
            minX: Math.min(...group.map((g) => g.minX)),
            minY: Math.min(...group.map((g) => g.minY)),
            maxX: Math.max(...group.map((g) => g.maxX)),
            maxY: Math.max(...group.map((g) => g.maxY)),
          });
        }
      }
    }
  }

  return boxes;
}

/**
 * Burns solid opaque black redaction bars into a public derivative PDF buffer
 * using normalized Document AI word_box coordinates. Never modifies the private original.
 */
export async function burnRedactionsIntoPdf(pdfBuffer, pages = [], { redactionRules = [], sensitivityFlags = [] } = {}) {
  if (!pdfBuffer) return { buffer: pdfBuffer, redactionBoxCount: 0 };

  let totalBoxes = 0;
  const boxesByPageNumber = new Map();

  for (const page of pages) {
    const terms = extractRedactedTermsForPage({
      rawOcrText: page.raw_ocr_text,
      approvedTranscription: page.approved_transcription,
      redactionRules,
      sensitivityFlags,
    });
    if (terms.length === 0) continue;
    const boxes = findRedactionBoxesForPage(page.word_boxes || [], terms);
    if (boxes.length > 0) {
      boxesByPageNumber.set(Number(page.page_number), boxes);
      totalBoxes += boxes.length;
    }
  }

  if (totalBoxes === 0) {
    return { buffer: pdfBuffer, redactionBoxCount: 0 };
  }

  const pdfDoc = await PDFDocument.load(pdfBuffer, { ignoreEncryption: true });
  const pdfPages = pdfDoc.getPages();

  for (const [pageNumber, boxes] of boxesByPageNumber.entries()) {
    const pdfPage = pdfPages[pageNumber - 1];
    if (!pdfPage) continue;
    const { width, height } = pdfPage.getSize();

    for (const box of boxes) {
      const pad = 3;
      const x = Math.max(0, box.minX * width - pad);
      const y = Math.max(0, (1 - box.maxY) * height - pad);
      const rectW = Math.min(width - x, (box.maxX - box.minX) * width + pad * 2);
      const rectH = Math.min(height - y, (box.maxY - box.minY) * height + pad * 2);

      pdfPage.drawRectangle({
        x,
        y,
        width: Math.max(rectW, 8),
        height: Math.max(rectH, 8),
        color: rgb(0, 0, 0),
        opacity: 1,
      });
    }
  }

  const savedBytes = await pdfDoc.save();
  return {
    buffer: Buffer.from(savedBytes),
    redactionBoxCount: totalBoxes,
  };
}

/**
 * Applies redaction rules to text without mutating raw OCR or original files.
 * Each rule: { term: string, reason?: string, replacement?: string }
 */
export function applyRedactionsToText(text, rules = []) {
  let output = String(text || '');
  const applied = [];

  for (const rule of rules) {
    const term = String(rule?.term || '').trim();
    if (!term) continue;
    const replacement = rule.replacement || '[REDACTED]';
    const regex = new RegExp(escapeRegExp(term), 'gi');
    let matchCount = 0;
    output = output.replace(regex, () => {
      matchCount += 1;
      return replacement;
    });
    if (matchCount > 0) {
      applied.push({
        term_length: term.length,
        reason: rule.reason || 'Sensitive information redacted by administrator',
        replacement,
        match_count: matchCount,
        applied_at: new Date().toISOString(),
      });
    }
  }

  return { text: output, applied };
}

/**
 * Recursively redacts sensitive strings inside approved metadata objects
 * so redacted facts cannot leak through metadata fields or search indexes.
 */
export function applyRedactionsToMetadata(metadata, rules = []) {
  if (!metadata || typeof metadata !== 'object') return metadata;
  if (Array.isArray(metadata)) {
    return metadata.map((item) => applyRedactionsToMetadata(item, rules));
  }
  const clone = {};
  for (const [key, value] of Object.entries(metadata)) {
    if (typeof value === 'string') {
      clone[key] = applyRedactionsToText(value, rules).text;
    } else if (Array.isArray(value)) {
      clone[key] = value.map((item) =>
        typeof item === 'string'
          ? applyRedactionsToText(item, rules).text
          : applyRedactionsToMetadata(item, rules)
      );
    } else if (value && typeof value === 'object') {
      clone[key] = applyRedactionsToMetadata(value, rules);
    } else {
      clone[key] = value;
    }
  }
  return clone;
}
