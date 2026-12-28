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
    .replace(/[“”"‘’']/g, '')
    .replace(/\s+/g, ' ')
    .trim();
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
 * Extracts direct quotations (>= 20 chars) from an AI answer to verify they exist
 * verbatim (up to whitespace/quote normalization) in retrieved approved transcriptions.
 */
export function extractDirectQuotations(answerText = '') {
  const quotes = [];
  const rx = /["“]([^"”]{20,300})["”]/g;
  let m;
  while ((m = rx.exec(String(answerText || ''))) !== null) {
    const candidate = m[1].trim();
    // Skip the standard refusal string itself
    if (candidate === DEFAULT_INSUFFICIENT_EVIDENCE_RESPONSE) continue;
    quotes.push(candidate);
  }
  return quotes;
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

    retrievedApprovedTexts.push(sourceTextForQuotes);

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
  const quotes = extractDirectQuotations(answerText);
  const normalizedCorpusBlob = normalizeForQuoteMatch(retrievedApprovedTexts.join(' \n '));
  const unverifiedQuotes = [];

  for (const q of quotes) {
    const normQ = normalizeForQuoteMatch(q);
    if (normQ.length >= 20 && !normalizedCorpusBlob.includes(normQ)) {
      unverifiedQuotes.push(q);
    }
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
    quotesChecked: quotes.length,
    unverifiedQuotes,
  };
}
