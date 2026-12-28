import zlib from 'zlib';

/**
 * Lightweight pure-Node ZIP reader to extract `word/document.xml` from DOCX files
 * without external dependencies.
 */
function extractZipEntry(buffer, targetName) {
  let offset = 0;
  while (offset + 30 <= buffer.length) {
    // Local file header signature 0x04034b50
    if (
      buffer[offset] !== 0x50 ||
      buffer[offset + 1] !== 0x4b ||
      buffer[offset + 2] !== 0x03 ||
      buffer[offset + 3] !== 0x04
    ) {
      break;
    }
    const compressionMethod = buffer.readUInt16LE(offset + 8);
    const compressedSize = buffer.readUInt32LE(offset + 18);
    const fileNameLen = buffer.readUInt16LE(offset + 26);
    const extraLen = buffer.readUInt16LE(offset + 28);
    const nameStart = offset + 30;
    const name = buffer.subarray(nameStart, nameStart + fileNameLen).toString('utf8');
    const dataStart = nameStart + fileNameLen + extraLen;
    const dataEnd = dataStart + compressedSize;

    if (name === targetName && compressedSize > 0 && dataEnd <= buffer.length) {
      const payload = buffer.subarray(dataStart, dataEnd);
      if (compressionMethod === 0) return payload;
      if (compressionMethod === 8) return zlib.inflateRawSync(payload);
    }

    if (compressedSize === 0) {
      // Data descriptor fallback: scan for next local header signature
      const nextIdx = buffer.indexOf(Buffer.from([0x50, 0x4b, 0x03, 0x04]), dataStart);
      if (nextIdx === -1) break;
      offset = nextIdx;
    } else {
      offset = dataEnd;
    }
  }
  return null;
}

function stripXmlToParagraphs(xmlString) {
  return String(xmlString || '')
    .replace(/<\/w:p>/gi, '\n')
    .replace(/<w:br[^>]*\/>/gi, '\n')
    .replace(/<w:tab[^>]*\/>/gi, '\t')
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * Checks if a PDF contains reliable uncompressed native text operators (BT ... ET / Tj / TJ).
 * If native text is sparse or compressed/image-only, returns null so Document AI OCR handles it.
 */
function tryExtractSimplePdfNativeText(buffer) {
  const latin = buffer.toString('latin1');
  const pageMatches = latin.match(/\/Type\s*\/Page\b/g);
  const estimatedPageCount = Math.max(1, pageMatches ? pageMatches.length : 1);

  const textChunks = [];
  const btRegex = /BT([\s\S]*?)ET/g;
  let match;
  while ((match = btRegex.exec(latin)) !== null) {
    const block = match[1];
    const litRegex = /\(([^()]*)\)\s*Tj/g;
    let lit;
    while ((lit = litRegex.exec(block)) !== null) {
      const cleaned = lit[1]
        .replace(/\\\(/g, '(')
        .replace(/\\\)/g, ')')
        .replace(/\\n/g, '\n')
        .replace(/\\\\/g, '\\');
      if (cleaned.trim()) textChunks.push(cleaned);
    }
  }

  const combined = textChunks.join(' ').replace(/\s+/g, ' ').trim();
  const printableRatio =
    combined.length > 0
      ? (combined.match(/[A-Za-z0-9\s.,;:'"!?$()-]/g) || []).length / combined.length
      : 0;

  // Never collapse multi-page PDFs into a single page via naive regex extraction;
  // route them to Document AI OCR so every page gets its own verified page number & text.
  if (estimatedPageCount === 1 && combined.length >= 60 && printableRatio > 0.85) {
    return {
      hasReliableNativeText: true,
      estimatedPageCount,
      pages: [
        {
          page_number: 1,
          text: combined,
          ocr_confidence: 0.99,
          image_quality_score: 0.99,
          word_boxes: [],
          rotation_degrees: 0,
        },
      ],
    };
  }

  return {
    hasReliableNativeText: false,
    estimatedPageCount,
    pages: [],
  };
}

/**
 * Extracts native text when reliable native text already exists (TXT, MD, DOCX, or text-layer PDF).
 * Avoids unnecessary Google Document AI OCR charges.
 */
export function extractNativeText(buffer, extension) {
  const ext = String(extension || '').toLowerCase();

  if (ext === '.txt' || ext === '.md') {
    const rawText = buffer.toString('utf8').replace(/\r\n/g, '\n');
    // Split on form feed (\f) or explicit page divider markers, else chunk cleanly
    const rawPages = rawText.includes('\f')
      ? rawText.split('\f').map((s) => s.trim()).filter(Boolean)
      : rawText.length > 4500
      ? rawText.match(/[\s\S]{1,4200}(?:\n|$)/g).map((s) => s.trim()).filter(Boolean)
      : [rawText.trim()];

    const pages = (rawPages.length ? rawPages : ['']).map((text, idx) => ({
      page_number: idx + 1,
      text,
      ocr_confidence: 0.99,
      image_quality_score: 0.99,
      word_boxes: [],
      rotation_degrees: 0,
    }));

    return {
      usedNativeExtraction: true,
      pages,
      rawText,
      estimatedCostUsd: 0,
    };
  }

  if (ext === '.docx') {
    const docXml = extractZipEntry(buffer, 'word/document.xml');
    if (docXml) {
      const text = stripXmlToParagraphs(docXml.toString('utf8'));
      const rawPages = text.length > 4500
        ? text.match(/[\s\S]{1,4200}(?:\n|$)/g).map((s) => s.trim()).filter(Boolean)
        : [text];
      return {
        usedNativeExtraction: true,
        pages: rawPages.map((pageText, idx) => ({
          page_number: idx + 1,
          text: pageText,
          ocr_confidence: 0.99,
          image_quality_score: 0.99,
          word_boxes: [],
          rotation_degrees: 0,
        })),
        rawText: text,
        estimatedCostUsd: 0,
      };
    }
    return { usedNativeExtraction: false, pages: [], rawText: '', estimatedCostUsd: 0 };
  }

  if (ext === '.pdf') {
    const pdfCheck = tryExtractSimplePdfNativeText(buffer);
    if (pdfCheck.hasReliableNativeText) {
      return {
        usedNativeExtraction: true,
        pages: pdfCheck.pages,
        rawText: pdfCheck.pages.map((p) => p.text).join('\n\n'),
        estimatedCostUsd: 0,
      };
    }
    return {
      usedNativeExtraction: false,
      estimatedPageCount: pdfCheck.estimatedPageCount,
      pages: [],
      rawText: '',
      estimatedCostUsd: 0,
    };
  }

  return { usedNativeExtraction: false, pages: [], rawText: '', estimatedCostUsd: 0 };
}
