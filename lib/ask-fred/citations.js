export const DEFAULT_INSUFFICIENT_EVIDENCE_RESPONSE =
  "I couldn't find enough evidence in the currently available archive to answer that question confidently.";

const PAGE_MARKER_REGEX =
  /\[\[DOC_ID:([a-f0-9-]+)\s*\|\s*PAGE_NUM:(\d+)\s*\|\s*PAGE_ID:([a-f0-9-]+)\]\]/gi;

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

    // Deterministically verify page number
    const rawPageNum = chunk.pageNumber ?? markers[0]?.pageNumber ?? null;
    const verifiedPage =
      rawPageNum && publishedPagesMap.has(Number(rawPageNum))
        ? publishedPagesMap.get(Number(rawPageNum))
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

    // Prefer the actual retrieved chunk text (stripped of index headers/markers) so excerpts
    // reflect the matched passage rather than letterhead/form boilerplate at the top of page 1.
    const cleanedChunk = String(chunkText || '')
      .replace(PAGE_MARKER_REGEX, '')
      .replace(/^(?:# .+|DOCUMENT_ID:.*|SOURCE_CLASSIFICATION:.*|DOCUMENT_TYPE:.*|HISTORICAL_DATE:.*|VERSION:.*|SUMMARY:.*|PEOPLE:.*|ALIASES:.*|ORGANIZATIONS:.*|LOCATIONS:.*|---\s*PAGE\s+\d+\s*---)\s*$/gim, '')
      .replace(/\s+/g, ' ')
      .trim();

    const fallbackExcerpt = String(
      doc.description || (verifiedPage ? verifiedPage.approved_transcription : '')
    )
      .replace(PAGE_MARKER_REGEX, '')
      .replace(/\s+/g, ' ')
      .trim();

    const cleanExcerpt = (cleanedChunk.length >= 25 ? cleanedChunk : fallbackExcerpt).slice(0, 260);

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
