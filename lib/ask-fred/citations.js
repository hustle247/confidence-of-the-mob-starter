export const DEFAULT_INSUFFICIENT_EVIDENCE_RESPONSE =
  "I couldn't find enough evidence in the currently available archive to answer that question confidently.";

const PAGE_MARKER_REGEX =
  /\[\[DOC_ID:([a-f0-9-]+)\s*\|\s*PAGE_NUM:(\d+)\s*\|\s*PAGE_ID:([a-f0-9-]+)\]\]/gi;

function extractAnswerKeywords(answerText = '') {
  const stopWords = new Set([
    'the', 'and', 'for', 'with', 'that', 'this', 'from', 'was', 'were', 'are',
    'about', 'into', 'have', 'has', 'had', 'their', 'they', 'them', 'which',
    'based', 'approved', 'archival', 'records', 'document', 'page', 'source',
  ]);
  return Array.from(
    new Set(
      String(answerText || '')
        .toLowerCase()
        .replace(/[^a-z0-9$\s-]/g, ' ')
        .split(/\s+/)
        .filter((w) => w.length >= 4 && !stopWords.has(w))
    )
  );
}

function selectBestCandidatePage(candidatePageNums, publishedPagesMap, answerText = '') {
  const validPages = candidatePageNums
    .map((n) => publishedPagesMap.get(Number(n)))
    .filter(Boolean);
  if (validPages.length === 0) return null;
  if (validPages.length === 1) return validPages[0];

  const terms = extractAnswerKeywords(answerText);
  if (terms.length === 0) return validPages[0];

  let bestPage = validPages[0];
  let bestScore = -1;

  for (const page of validPages) {
    const lower = String(page.approved_transcription || '').toLowerCase();
    let score = 0;
    for (const term of terms) {
      if (lower.includes(term)) {
        score += term.length >= 6 ? 3 : 1.5;
      }
    }
    if (score > bestScore) {
      bestScore = score;
      bestPage = page;
    }
  }
  return bestPage;
}

function selectSupportingTranscriptionExcerpt(approvedText = '', answerText = '', chunkText = '') {
  const cleanApproved = String(approvedText || '')
    .replace(PAGE_MARKER_REGEX, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleanApproved) return '';

  // Build candidate sentence/clause windows from the approved transcription ONLY (never AI summaries)
  const stopWords = new Set([
    'the', 'and', 'for', 'with', 'that', 'this', 'from', 'was', 'were', 'are',
    'about', 'into', 'have', 'has', 'had', 'their', 'they', 'them', 'which',
    'based', 'approved', 'archival', 'records', 'document', 'page', 'source',
  ]);
  const answerTerms = Array.from(
    new Set(
      String(answerText || '')
        .toLowerCase()
        .replace(/[^a-z0-9$\s-]/g, ' ')
        .split(/\s+/)
        .filter((w) => w.length >= 4 && !stopWords.has(w))
    )
  );

  // Split approved transcription into readable ~220-char windows on sentence/line breaks
  const rawSegments = String(approvedText || '')
    .replace(PAGE_MARKER_REGEX, '')
    .split(/(?<=[.!?])\s+|\n+/)
    .map((s) => s.replace(/\s+/g, ' ').trim())
    .filter((s) => s.length >= 15);

  const windows = [];
  for (let i = 0; i < rawSegments.length; i += 1) {
    let win = rawSegments[i];
    let j = i + 1;
    while (j < rawSegments.length && win.length < 180) {
      win = `${win} ${rawSegments[j]}`;
      j += 1;
    }
    windows.push(win.slice(0, 260));
  }

  if (windows.length === 0) return cleanApproved.slice(0, 260);

  // Score each approved-transcription window by overlap with the answer terms
  // and penalize telegraph/form boilerplate headers
  const boilerplateRx = /check the class of service|otherwise this message will be sent|domestic service|day letter|night letter|full rate|w\.\s*p\.\s*marshall/i;
  let bestWindow = windows[0];
  let bestScore = -999;

  for (const w of windows) {
    const lower = w.toLowerCase();
    let score = 0;
    for (const term of answerTerms) {
      if (lower.includes(term)) score += 2;
    }
    if (boilerplateRx.test(w)) score -= 6;
    if (score > bestScore) {
      bestScore = score;
      bestWindow = w;
    }
  }

  // If no answer terms matched (e.g. short answer), prefer non-boilerplate chunk text from transcription
  if (bestScore <= 0 && chunkText) {
    const cleanedChunk = String(chunkText)
      .replace(PAGE_MARKER_REGEX, '')
      .replace(/^(?:# .+|DOCUMENT_ID:.*|SOURCE_CLASSIFICATION:.*|DOCUMENT_TYPE:.*|HISTORICAL_DATE:.*|VERSION:.*|SUMMARY:.*|PEOPLE:.*|ALIASES:.*|ORGANIZATIONS:.*|LOCATIONS:.*|---\s*PAGE\s+\d+\s*---)\s*$/gim, '')
      .replace(/\s+/g, ' ')
      .trim();
    if (cleanedChunk.length >= 25 && !boilerplateRx.test(cleanedChunk) && cleanApproved.toLowerCase().includes(cleanedChunk.slice(0, 40).toLowerCase())) {
      return cleanedChunk.slice(0, 260);
    }
  }

  return bestWindow.slice(0, 260);
}

function normalizeForQuoteMatch(text = '') {
  return String(text || '')
    .toLowerCase()
    .replace(/([a-z])-\s+([a-z])/g, '$1$2')
    .replace(/[“”"‘’']/g, '')
    .replace(/\s+/g, ' ')
    .replace(/^[,.;:!?\s]+|[,.;:!?\s]+$/g, '')
    .trim();
}

function isWithinOneCharEdit(a, b) {
  if (a === b) return true;
  // Never allow fuzzy edits on numbers/dates/amounts
  if (/\d/.test(a) || /\d/.test(b)) return false;
  if (Math.abs(a.length - b.length) > 1) return false;
  if (a.length < 2 || b.length < 2) return false;
  let i = 0;
  let j = 0;
  let edits = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      i += 1;
      j += 1;
    } else {
      edits += 1;
      if (edits > 1) return false;
      if (a.length > b.length) i += 1;
      else if (b.length > a.length) j += 1;
      else {
        i += 1;
        j += 1;
      }
    }
  }
  if (i < a.length || j < b.length) edits += 1;
  return edits <= 1;
}

function quoteMatchesApprovedCorpus(normQ, normalizedCorpusBlob) {
  if (!normQ) return false;
  if (normalizedCorpusBlob.includes(normQ)) return true;

  // For long verbatim quotes (>= 6 words), tolerate up to 10% (max 2) single-character
  // OCR typos (e.g. "or" vs "for", "confidenial" vs "confidential") while strictly rejecting
  // any substituted word, number/date change, or fabricated phrase.
  const stripWordPunct = (w) => w.replace(/^[,.;:!?()\[\]]+|[,.;:!?()\[\]]+$/g, '');
  const qWords = normQ.split(' ').map(stripWordPunct).filter(Boolean);
  if (qWords.length < 6) return false;

  const corpusWords = normalizedCorpusBlob.split(' ').map(stripWordPunct).filter(Boolean);
  const maxTypos = Math.min(2, Math.max(1, Math.floor(qWords.length * 0.1)));

  // Pick a 3-word exact anchor from the middle/end/start of the quote for fast lookup
  const anchorPositions = [
    Math.floor(qWords.length / 2),
    Math.max(0, qWords.length - 3),
    0,
  ];

  const candidateStarts = new Set();
  for (const offset of anchorPositions) {
    if (offset + 3 > qWords.length) continue;
    const w0 = qWords[offset];
    const w1 = qWords[offset + 1];
    const w2 = qWords[offset + 2];
    for (let k = 0; k <= corpusWords.length - 3; k += 1) {
      if (corpusWords[k] === w0 && corpusWords[k + 1] === w1 && corpusWords[k + 2] === w2) {
        const start = k - offset;
        if (start >= 0 && start + qWords.length <= corpusWords.length) {
          candidateStarts.add(start);
        }
      }
    }
  }

  for (const start of candidateStarts) {
    let typos = 0;
    let ok = true;
    for (let idx = 0; idx < qWords.length; idx += 1) {
      const qw = qWords[idx];
      const cw = corpusWords[start + idx];
      if (qw === cw) continue;
      if (isWithinOneCharEdit(qw, cw)) {
        typos += 1;
        if (typos > maxTypos) {
          ok = false;
          break;
        }
      } else {
        ok = false;
        break;
      }
    }
    if (ok) return true;
  }

  return false;
}

/**
 * Extracts deterministic DOC_ID / PAGE_NUM / PAGE_ID references from retrieved chunk text.
 */
export function extractDeterministicMarkers(text = '') {
  const matches = [];
  let m;
  const rx = new RegExp(PAGE_MARKER_REGEX.source, 'gi');
  while ((m = rx.exec(String(text || ''))) !== null) {
    matches.push({
      documentId: m[1],
      pageNumber: Number(m[2]),
      pageId: m[3],
    });
  }
  return matches;
}

/**
 * Parses direct quotations from an AI answer using a balanced state-machine scanner
 * (never mis-matching across the gap between two separate short quotes).
 *
 * Handles:
 * - Straight double quotes ("...") and curly double quotes (“...”)
 * - Genuine multi-line quotes (checked verbatim across line breaks)
 * - Unclosed quotes missing a closing mark (captured up to paragraph/bullet boundary or EOF so fabricated unclosed quotes still fail)
 * - Short quotes (< minLength) separated for logging/auditing
 */
export function parseDirectQuotations(answerText = '', { minLength = 20, maxLength = 300 } = {}) {
  const text = String(answerText || '');
  const checkedQuotes = [];
  const shortQuotes = [];
  const unclosedQuotes = [];

  let i = 0;
  const len = text.length;

  const isBoundaryAt = (pos) => {
    if (text[pos] !== '\n') return false;
    const next = text[pos + 1];
    // Paragraph break (\n\n) or new markdown bullet/heading starts a new block
    if (next === '\n') return true;
    const rest = text.slice(pos + 1);
    if (/^[ \t]*(?:[*+-]\s+|\d+\.\s+|#+\s+)/.test(rest)) return true;
    return false;
  };

  while (i < len) {
    const ch = text[i];

    // Detect opening quote: curly opening “ or straight " (ignoring escaped \" and inch marks like 5")
    const isCurlyOpen = ch === '“';
    const isStraightOpen =
      ch === '"' &&
      (i === 0 || text[i - 1] !== '\\') &&
      !(i > 0 && /\d/.test(text[i - 1]) && (i + 1 >= len || /[\s.,;:!?)]/.test(text[i + 1])));

    if (!isCurlyOpen && !isStraightOpen) {
      i += 1;
      continue;
    }

    const closeChar = isCurlyOpen ? '”' : '"';
    const start = i + 1;
    let j = start;
    let closed = false;
    let hitBoundary = false;

    while (j < len) {
      if (text[j] === '\\' && j + 1 < len) {
        j += 2;
        continue;
      }
      if (text[j] === closeChar || (isCurlyOpen && text[j] === '"')) {
        closed = true;
        break;
      }
      if (isBoundaryAt(j)) {
        hitBoundary = true;
        break;
      }
      j += 1;
    }

    const rawQuote = text.slice(start, j).trim();
    if (rawQuote && rawQuote !== DEFAULT_INSUFFICIENT_EVIDENCE_RESPONSE) {
      const normLen = normalizeForQuoteMatch(rawQuote).length;
      if (!closed) {
        // Missing closing quote mark — still verify if substantial so fabricated unclosed quotes fail
        const snippet = rawQuote.slice(0, maxLength).trim();
        if (normalizeForQuoteMatch(snippet).length >= minLength) {
          unclosedQuotes.push(snippet);
        } else if (normLen >= 3) {
          shortQuotes.push(snippet);
        }
      } else if (normLen < minLength) {
        if (normLen >= 3) {
          shortQuotes.push(rawQuote);
        }
      } else if (rawQuote.length <= maxLength) {
        checkedQuotes.push(rawQuote);
      } else {
        checkedQuotes.push(rawQuote.slice(0, maxLength).trim());
      }
    }

    i = closed ? j + 1 : hitBoundary ? j + 1 : len;
  }

  return { checkedQuotes, shortQuotes, unclosedQuotes };
}

/**
 * Extracts direct quotations (>= 20 chars, plus substantial unclosed quotes) from an AI answer
 * to verify they exist verbatim (up to whitespace/quote normalization) in retrieved approved transcriptions.
 */
export function extractDirectQuotations(answerText = '') {
  const { checkedQuotes, unclosedQuotes } = parseDirectQuotations(answerText);
  return [...checkedQuotes, ...unclosedQuotes];
}

/**
 * Server-side citation and quotation validator.
 *
 * Guarantees:
 * 1. 100% of returned citations resolve to approved, published, public documents.
 * 2. Private/unapproved documents are NEVER exposed.
 * 3. Page numbers are only attached when deterministically verified against published pages;
 *    otherwise downgraded to document-level citations (never fabricated).
 * 4. Direct quotations in the answer are verified against approved retrieved transcriptions.
 */
export function validateCitationsAndQuotes({
  answerText,
  retrievedChunks = [],
  approvedCorpus = [],
}) {
  const approvedDocMap = new Map();
  const approvedPagesByDoc = new Map();

  for (const entry of approvedCorpus) {
    if (
      entry.document.publication_status !== 'published' ||
      entry.document.review_status !== 'approved' ||
      entry.document.access_level !== 'public'
    ) {
      continue;
    }
    approvedDocMap.set(entry.document.id, entry.document);
    approvedPagesByDoc.set(
      entry.document.id,
      new Map((entry.pages || []).filter((p) => p.is_published).map((p) => [p.page_number, p]))
    );
  }

  const verifiedCitations = [];
  const seenKeys = new Set();
  const droppedSources = [];
  const retrievedApprovedTexts = [];

  for (const chunk of retrievedChunks) {
    const chunkText = String(chunk.text || '');
    const markers = extractDeterministicMarkers(
      `${chunk.marker || ''}\n${chunkText}`
    );

    const candidateDocId = chunk.documentId || markers[0]?.documentId || null;
    if (!candidateDocId || !approvedDocMap.has(candidateDocId)) {
      droppedSources.push({
        reason: candidateDocId ? 'unapproved_document' : 'missing_document_id',
        documentId: candidateDocId,
        displayTitle: chunk.displayTitle || null,
        snippet: chunkText.replace(/\s+/g, ' ').trim().slice(0, 120),
      });
      continue;
    }

    const doc = approvedDocMap.get(candidateDocId);
    const publishedPagesMap = approvedPagesByDoc.get(candidateDocId);

    // Deterministically verify page number — if a chunk bridges a page boundary
    // (contains markers for multiple pages, e.g. Page 1 & Page 2), pick the
    // verified page among those candidates whose approved transcription supports the answer.
    const candidatePageNums = Array.from(
      new Set([
        ...(Array.isArray(chunk.candidatePageNumbers) ? chunk.candidatePageNumbers : []),
        ...markers
          .filter((m) => m.documentId === doc.id && m.pageNumber)
          .map((m) => Number(m.pageNumber)),
        ...(chunk.pageNumber ? [Number(chunk.pageNumber)] : []),
      ])
    ).filter((n) => Number.isFinite(n) && n > 0);

    const verifiedPage =
      candidatePageNums.length > 1
        ? selectBestCandidatePage(candidatePageNums, publishedPagesMap, answerText)
        : candidatePageNums.length === 1 && publishedPagesMap.has(candidatePageNums[0])
        ? publishedPagesMap.get(candidatePageNums[0])
        : null;

    const dedupeKey = `${doc.id}:${verifiedPage ? verifiedPage.page_number : 'doc'}`;
    if (seenKeys.has(dedupeKey)) continue;
    seenKeys.add(dedupeKey);

    const sourceTextForQuotes = verifiedPage
      ? verifiedPage.approved_transcription
      : Array.from(publishedPagesMap.values())
          .map((p) => p.approved_transcription)
          .join('\n');

    // Include the document title and all published pages of the retrieved approved document
    // so verbatim quotes from adjacent pages of the same retrieved document verify cleanly
    retrievedApprovedTexts.push(
      doc.display_title || '',
      ...Array.from(publishedPagesMap.values()).map((p) => p.approved_transcription || '')
    );

    // Citation excerpts ALWAYS quote the approved transcription (never the AI summary),
    // selecting the passage that best supports the answer and avoiding form boilerplate.
    const cleanExcerpt = selectSupportingTranscriptionExcerpt(
      sourceTextForQuotes,
      answerText,
      chunkText
    );

    verifiedCitations.push({
      document_id: doc.id,
      document_title: doc.display_title,
      document_date_raw: doc.document_date_raw || null,
      source_classification: doc.source_classification || 'original_archive_document',
      document_type: doc.document_type || 'other',
      page_id: verifiedPage ? verifiedPage.id : null,
      page_number: verifiedPage ? verifiedPage.page_number : null,
      page_verified: Boolean(verifiedPage),
      excerpt: cleanExcerpt,
      internal_url: verifiedPage
        ? `/archive/document/${doc.id}?page=${verifiedPage.page_number}`
        : `/archive/document/${doc.id}`,
    });
  }

  // Verify direct quotations in the AI response against approved retrieved transcriptions
  const { checkedQuotes, shortQuotes, unclosedQuotes } = parseDirectQuotations(answerText);
  const quotesToVerify = [...checkedQuotes, ...unclosedQuotes];
  const normalizedCorpusBlob = normalizeForQuoteMatch(retrievedApprovedTexts.join(' \n '));
  const unverifiedQuotes = [];

  for (const q of quotesToVerify) {
    const normQ = normalizeForQuoteMatch(q);
    if (normQ.length >= 20 && !quoteMatchesApprovedCorpus(normQ, normalizedCorpusBlob)) {
      unverifiedQuotes.push(q);
    }
  }

  // Audit & log quotes skipped because they are shorter than 20 chars
  const skippedShortQuotes = shortQuotes.map((q) => {
    const normQ = normalizeForQuoteMatch(q);
    const inSource = normQ.length > 0 && normalizedCorpusBlob.includes(normQ);
    return { quote: q, inSource };
  });
  const skippedShortQuotesNotInSource = skippedShortQuotes.filter((s) => !s.inSource);
  if (skippedShortQuotes.length > 0) {
    console.info(
      `[Ask Fred Quote Check] Skipped ${skippedShortQuotes.length} short quote(s) (<20 chars); ${skippedShortQuotesNotInSource.length} not found in retrieved docs: ${skippedShortQuotes
        .map((s) => `${s.inSource ? 'OK' : 'MISS'}:"${s.quote}"`)
        .join(', ')}`
    );
  }

  const isRefusal = String(answerText || '')
    .toLowerCase()
    .includes("couldn't find enough evidence in the currently available archive");

  const valid =
    isRefusal || (verifiedCitations.length > 0 && unverifiedQuotes.length === 0);

  return {
    valid,
    isRefusal,
    citations: isRefusal ? [] : verifiedCitations,
    droppedSources,
    quotesChecked: quotesToVerify.length,
    unverifiedQuotes,
    unclosedQuotesCount: unclosedQuotes.length,
    skippedShortQuotesCount: skippedShortQuotes.length,
    skippedShortQuotesNotInSourceCount: skippedShortQuotesNotInSource.length,
    skippedShortQuotes,
  };
}
