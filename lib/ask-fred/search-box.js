import { getAskFredConfig } from './config.js';
import { listApprovedPublishedCorpus } from './db.js';
import { recordUsage } from './usage.js';

/**
 * Generates character trigrams for historical spelling variation fuzzy matching
 * (matches PostgreSQL pg_trgm behavior in local/mock mode).
 */
function buildTrigrams(str) {
  const padded = `  ${String(str || '').toLowerCase().replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim()} `;
  const set = new Set();
  for (let i = 0; i <= padded.length - 3; i += 1) {
    set.add(padded.slice(i, i + 3));
  }
  return set;
}

function trigramSimilarity(a, b) {
  const triA = buildTrigrams(a);
  const triB = buildTrigrams(b);
  if (triA.size === 0 || triB.size === 0) return 0;
  let intersection = 0;
  for (const t of triA) {
    if (triB.has(t)) intersection += 1;
  }
  return (2 * intersection) / (triA.size + triB.size);
}

function parseQueryTokens(query = '') {
  const exactPhrases = [];
  let remaining = String(query || '');
  remaining = remaining.replace(/"([^"]+)"/g, (_, phrase) => {
    const clean = phrase.trim();
    if (clean) exactPhrases.push(clean);
    return ' ';
  });
  const keywords = remaining
    .toLowerCase()
    .replace(/[^a-z0-9$'-]+/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 2);
  return { exactPhrases, keywords, rawTrimmed: String(query || '').trim() };
}

function buildExcerpt(text, needles = []) {
  const raw = String(text || '').replace(/\s+/g, ' ').trim();
  if (!raw) return '';
  const lower = raw.toLowerCase();
  let bestIdx = -1;
  for (const n of needles) {
    const idx = lower.indexOf(n.toLowerCase());
    if (idx !== -1 && (bestIdx === -1 || idx < bestIdx)) {
      bestIdx = idx;
    }
  }
  if (bestIdx === -1) return raw.slice(0, 260);
  const start = Math.max(0, bestIdx - 90);
  const end = Math.min(raw.length, bestIdx + 180);
  return `${start > 0 ? '…' : ''}${raw.slice(start, end)}${end < raw.length ? '…' : ''}`;
}

/**
 * MODE B — "Search the Box" Traditional Archival Search.
 * Runs 100% independently of Gemini (PostgreSQL RPC in live mode, deterministic local search in dev/fallback).
 * Strictly searches ONLY approved, published, public documents & pages.
 */
export async function searchTheBox(
  {
    q = '',
    documentType = null,
    sourceClassification = null,
    collectionId = null,
    dateFrom = null,
    dateTo = null,
    fuzzy = false,
    sort = 'relevance', // 'relevance' | 'date_asc' | 'date_desc'
    limit = 50,
    offset = 0,
    allowSynthetic = false,
  } = {},
  config = getAskFredConfig()
) {
  const startMs = Date.now();
  const safeLimit = Math.min(Math.max(Number(limit) || 50, 1), 100);
  const safeOffset = Math.max(Number(offset) || 0, 0);

  // Live Supabase PostgreSQL RPC path
  if (config.providers.useSupabase && !allowSynthetic) {
    const rpcUrl = `${config.supabase.url}/rest/v1/rpc/search_archive_pages`;
    const key = config.supabase.secretKey || config.supabase.serviceRoleKey;
    const rpcHeaders = {
      apikey: key,
      'Content-Type': 'application/json',
    };
    if (key && !key.startsWith('sb_')) {
      rpcHeaders.Authorization = `Bearer ${key}`;
    }
    const res = await fetch(rpcUrl, {
      method: 'POST',
      headers: rpcHeaders,
      body: JSON.stringify({
        query_text: String(q || ''),
        filter_document_type: documentType || null,
        filter_source_classification: sourceClassification || null,
        filter_collection_id: collectionId || null,
        filter_date_from: dateFrom || null,
        filter_date_to: dateTo || null,
        enable_fuzzy: Boolean(fuzzy),
        sort_mode: sort,
        result_limit: safeLimit,
        result_offset: safeOffset,
      }),
    });

    if (res.ok) {
      const rawText = await res.text();
      const rows = rawText && rawText.trim() ? JSON.parse(rawText) : [];
      const results = rows.map((row) => ({
        page_id: row.page_id,
        document_id: row.document_id,
        page_number: row.page_number,
        display_title: row.display_title,
        document_type: row.document_type,
        source_classification: row.source_classification,
        document_date_raw: row.document_date_raw,
        document_date_start: row.document_date_start,
        date_precision: row.date_precision,
        collection_id: row.collection_id,
        match_type: row.match_type === 'exact' ? 'exact' : row.match_type === 'browse' ? 'browse' : 'approximate',
        relevance_score: Number(row.relevance_score || 0),
        excerpt: row.excerpt || '',
        internal_url: `/archive/document/${row.document_id}?page=${row.page_number}`,
      }));

      await recordUsage(
        {
          event_type: 'search_box',
          provider: 'supabase_postgres',
          latency_ms: Date.now() - startMs,
          status: 'ok',
          metadata: { queryLength: String(q || '').length, resultCount: results.length },
        },
        config
      );

      return {
        totalCount: results.length,
        exactCount: results.filter((r) => r.match_type === 'exact').length,
        approximateCount: results.filter((r) => r.match_type === 'approximate').length,
        results,
        provider: 'supabase_postgres',
        latencyMs: Date.now() - startMs,
      };
    }
  }

  // Deterministic Local / Fallback Search over Approved Published Corpus
  const corpus = await listApprovedPublishedCorpus({ allowSynthetic }, config);
  const { exactPhrases, keywords, rawTrimmed } = parseQueryTokens(q);
  const allMatches = [];

  for (const { document: doc, pages } of corpus) {
    if (documentType && doc.document_type !== documentType) continue;
    if (sourceClassification && doc.source_classification !== sourceClassification) continue;
    if (collectionId && doc.collection_id !== collectionId) continue;
    if (dateFrom && doc.document_date_end && doc.document_date_end < dateFrom) continue;
    if (dateTo && doc.document_date_start && doc.document_date_start > dateTo) continue;

    const meta = doc.approved_metadata || {};
    const metaBlob = [
      doc.display_title,
      doc.description,
      doc.document_date_raw,
      ...(meta.people || []),
      ...(meta.aliases || []),
      ...(meta.organizations || []),
      ...(meta.locations || []),
      ...(meta.keywords || []),
    ]
      .filter(Boolean)
      .join(' ');

    for (const page of pages) {
      const pageText = String(page.approved_transcription || '');
      // Include document-level metadata on page 1 only so page-level matches stay accurate
      const fullHaystack =
        page.page_number === 1
          ? `${metaBlob}\n${pageText}`.toLowerCase()
          : pageText.toLowerCase();

      if (!rawTrimmed) {
        allMatches.push({
          page_id: page.id,
          document_id: doc.id,
          page_number: page.page_number,
          display_title: doc.display_title,
          document_type: doc.document_type,
          source_classification: doc.source_classification,
          document_date_raw: doc.document_date_raw,
          document_date_start: doc.document_date_start,
          date_precision: doc.date_precision,
          collection_id: doc.collection_id,
          match_type: 'browse',
          relevance_score: 1,
          excerpt: buildExcerpt(pageText, []),
          internal_url: `/archive/document/${doc.id}?page=${page.page_number}`,
        });
        continue;
      }

      // Check exact phrases first
      const phrasesMatched = exactPhrases.every((ph) => fullHaystack.includes(ph.toLowerCase()));
      if (exactPhrases.length > 0 && !phrasesMatched) continue;

      const rawExactHit = fullHaystack.includes(rawTrimmed.toLowerCase());
      const keywordHits = keywords.filter((kw) => fullHaystack.includes(kw));
      const allKeywordsExact = keywords.length > 0 && keywordHits.length === keywords.length;

      let matchType = null;
      let score = 0;

      if (
        rawExactHit ||
        (exactPhrases.length > 0 && phrasesMatched && (keywords.length === 0 || allKeywordsExact)) ||
        allKeywordsExact
      ) {
        matchType = 'exact';
        score = (rawExactHit ? 3.0 : 2.0) + keywordHits.length * 0.5 + exactPhrases.length * 1.5;
      } else if (keywordHits.length > 0) {
        matchType = 'approximate';
        score = keywordHits.length / Math.max(1, keywords.length);
      } else if (fuzzy) {
        // Check trigram similarity against words in text & title for historical spelling variations
        const words = fullHaystack.split(/\s+/).filter((w) => w.length >= 3);
        let bestSim = trigramSimilarity(rawTrimmed, doc.display_title || '');
        for (const kw of keywords.length ? keywords : [rawTrimmed.toLowerCase()]) {
          for (const w of words) {
            const sim = trigramSimilarity(kw, w);
            if (sim > bestSim) bestSim = sim;
          }
        }
        if (bestSim >= 0.45) {
          matchType = 'approximate';
          score = Number(bestSim.toFixed(3));
        }
      }

      if (matchType) {
        allMatches.push({
          page_id: page.id,
          document_id: doc.id,
          page_number: page.page_number,
          display_title: doc.display_title,
          document_type: doc.document_type,
          source_classification: doc.source_classification,
          document_date_raw: doc.document_date_raw,
          document_date_start: doc.document_date_start,
          date_precision: doc.date_precision,
          collection_id: doc.collection_id,
          match_type: matchType,
          relevance_score: Number(score.toFixed(3)),
          excerpt: buildExcerpt(pageText, [...exactPhrases, ...keywords, rawTrimmed]),
          internal_url: `/archive/document/${doc.id}?page=${page.page_number}`,
        });
      }
    }
  }

  // Sort results
  allMatches.sort((a, b) => {
    if (sort === 'date_asc') {
      return (a.document_date_start || '9999-99-99').localeCompare(b.document_date_start || '9999-99-99');
    }
    if (sort === 'date_desc') {
      return (b.document_date_start || '0000-00-00').localeCompare(a.document_date_start || '0000-00-00');
    }
    if (b.relevance_score !== a.relevance_score) return b.relevance_score - a.relevance_score;
    return a.page_number - b.page_number;
  });

  const paged = allMatches.slice(safeOffset, safeOffset + safeLimit);
  const latencyMs = Date.now() - startMs;

  await recordUsage(
    {
      event_type: 'search_box',
      provider: 'local_archive_search',
      latency_ms: latencyMs,
      status: 'ok',
      metadata: { queryLength: rawTrimmed.length, totalCount: allMatches.length },
    },
    config
  );

  return {
    totalCount: allMatches.length,
    exactCount: allMatches.filter((r) => r.match_type === 'exact').length,
    approximateCount: allMatches.filter((r) => r.match_type === 'approximate').length,
    results: paged,
    provider: 'local_archive_search',
    latencyMs,
  };
}
