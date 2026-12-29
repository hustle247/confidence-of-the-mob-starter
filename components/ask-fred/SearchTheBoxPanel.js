import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { DOCUMENT_TYPES, SOURCE_CLASSIFICATIONS } from '../../lib/ask-fred/constants';

const SEARCH_STORAGE_KEY = 'ask_fred_search_state_v1';

/**
 * Safely renders PostgreSQL ts_headline <<word>> highlight markers as React <mark> elements.
 * All text is React-escaped automatically (zero dangerouslySetInnerHTML).
 */
function renderHighlightedExcerpt(excerpt = '') {
  const parts = String(excerpt || '').split(/(<<[^<>]+>>)/g);
  return parts.map((part, idx) => {
    if (part.startsWith('<<') && part.endsWith('>>') && part.length > 4) {
      return (
        <mark
          key={idx}
          className="bg-stamp/30 text-paper px-1 py-0.5 rounded-[3px] font-semibold"
        >
          {part.slice(2, -2)}
        </mark>
      );
    }
    return part;
  });
}

/**
 * Groups page-level Mode B results into one card per document,
 * then groups those documents under their assigned Collections.
 */
function groupResultsByCollectionAndDocument(results = [], collections = []) {
  const collectionNameById = new Map(
    (collections || []).map((c) => [c.id, c.name])
  );

  // 1. Deduplicate subpages into a single document entry (preserving sort order)
  const docMap = new Map();
  for (const row of results || []) {
    if (!docMap.has(row.document_id)) {
      docMap.set(row.document_id, {
        document_id: row.document_id,
        display_title: row.display_title,
        document_type: row.document_type,
        source_classification: row.source_classification,
        document_date_raw: row.document_date_raw,
        collection_id: row.collection_id || null,
        collection_name:
          (row.collection_id && collectionNameById.get(row.collection_id)) || 'General Archive',
        match_type: row.match_type,
        best_page_number: row.page_number,
        best_internal_url: row.internal_url,
        best_excerpt: row.excerpt || '',
        pages: [row.page_number],
      });
    } else {
      const existing = docMap.get(row.document_id);
      if (!existing.pages.includes(row.page_number)) {
        existing.pages.push(row.page_number);
      }
      if (row.match_type === 'exact' && existing.match_type !== 'exact') {
        existing.match_type = 'exact';
        existing.best_page_number = row.page_number;
        existing.best_internal_url = row.internal_url;
        if (row.excerpt) existing.best_excerpt = row.excerpt;
      }
      if (!existing.best_excerpt && row.excerpt) {
        existing.best_excerpt = row.excerpt;
      }
    }
  }

  const uniqueDocs = Array.from(docMap.values()).map((doc) => ({
    ...doc,
    pages: [...doc.pages].sort((a, b) => a - b),
  }));

  // 2. Group unique documents by Collection
  const groupMap = new Map();
  for (const doc of uniqueDocs) {
    const key = doc.collection_id || '__unassigned__';
    if (!groupMap.has(key)) {
      groupMap.set(key, {
        key,
        collectionId: doc.collection_id,
        collectionName: doc.collection_name,
        documents: [],
      });
    }
    groupMap.get(key).documents.push(doc);
  }

  const groups = Array.from(groupMap.values()).sort((a, b) => {
    if (a.key === '__unassigned__') return 1;
    if (b.key === '__unassigned__') return -1;
    return a.collectionName.localeCompare(b.collectionName);
  });

  return { uniqueDocs, groups };
}

export default function SearchTheBoxPanel() {
  const [q, setQ] = useState('');
  const [documentType, setDocumentType] = useState('');
  const [sourceClassification, setSourceClassification] = useState('');
  const [collectionId, setCollectionId] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [fuzzy, setFuzzy] = useState(false);
  const [sort, setSort] = useState('relevance');

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [data, setData] = useState(null);
  const [hydrated, setHydrated] = useState(false);
  const skipNextFilterRunRef = useRef(false);

  // Restore previous search query, filters, and results when returning from a document
  useEffect(() => {
    try {
      const raw = window.sessionStorage.getItem(SEARCH_STORAGE_KEY);
      if (raw) {
        const saved = JSON.parse(raw);
        skipNextFilterRunRef.current = true;
        if (typeof saved.q === 'string') setQ(saved.q);
        if (typeof saved.documentType === 'string') setDocumentType(saved.documentType);
        if (typeof saved.sourceClassification === 'string') setSourceClassification(saved.sourceClassification);
        if (typeof saved.collectionId === 'string') setCollectionId(saved.collectionId);
        if (typeof saved.dateFrom === 'string') setDateFrom(saved.dateFrom);
        if (typeof saved.dateTo === 'string') setDateTo(saved.dateTo);
        if (typeof saved.fuzzy === 'boolean') setFuzzy(saved.fuzzy);
        if (typeof saved.sort === 'string') setSort(saved.sort);
        if (saved.data) setData(saved.data);
      }
    } catch {
      // Ignore storage errors
    } finally {
      setHydrated(true);
    }
  }, []);

  const runSearch = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const params = new URLSearchParams();
      if (q.trim()) params.set('q', q.trim());
      if (documentType) params.set('documentType', documentType);
      if (sourceClassification) params.set('sourceClassification', sourceClassification);
      if (collectionId) params.set('collectionId', collectionId);
      if (dateFrom) params.set('dateFrom', dateFrom);
      if (dateTo) params.set('dateTo', dateTo);
      if (fuzzy) params.set('fuzzy', 'true');
      params.set('sort', sort);

      const res = await fetch(`/api/archive/search?${params.toString()}`);
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Archive search failed.');
      setData(json);
      try {
        window.sessionStorage.setItem(
          SEARCH_STORAGE_KEY,
          JSON.stringify({
            q,
            documentType,
            sourceClassification,
            collectionId,
            dateFrom,
            dateTo,
            fuzzy,
            sort,
            data: json,
          })
        );
      } catch {}
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, [q, documentType, sourceClassification, collectionId, dateFrom, dateTo, fuzzy, sort]);

  useEffect(() => {
    if (!hydrated) return;
    if (skipNextFilterRunRef.current) {
      skipNextFilterRunRef.current = false;
      return;
    }
    runSearch();
  }, [hydrated, documentType, sourceClassification, collectionId, fuzzy, sort]);

  const handleSubmit = (e) => {
    e.preventDefault();
    runSearch();
  };

  const resetFilters = () => {
    setQ('');
    setDocumentType('');
    setSourceClassification('');
    setCollectionId('');
    setDateFrom('');
    setDateTo('');
    setFuzzy(false);
    setSort('relevance');
    try {
      window.sessionStorage.removeItem(SEARCH_STORAGE_KEY);
    } catch {}
  };

  return (
    <section aria-label="Search the Box archival search" className="space-y-6">
      {/* Search Controls */}
      <form
        onSubmit={handleSubmit}
        className="bg-ink-2 border border-rule rounded-[6px] p-5 sm:p-6 space-y-4"
      >
        <div className="flex flex-col sm:flex-row gap-3">
          <input
            type="search"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder='Search exact keywords or "exact phrases" (e.g. "Maverick Square", Pastore, 1959)…'
            aria-label="Search approved archival transcriptions"
            className="flex-1 bg-ink border border-rule rounded-[4px] px-4 py-3 text-sm text-text placeholder:text-text-dim focus:border-stamp focus:outline-none"
          />
          <button
            type="submit"
            disabled={loading}
            className="btn btn-primary py-3 px-6 shrink-0 cursor-pointer disabled:opacity-40"
          >
            {loading ? 'Searching…' : 'Search the Box'}
          </button>
        </div>

        {/* Structured Filters */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
          <select
            value={documentType}
            onChange={(e) => setDocumentType(e.target.value)}
            aria-label="Filter by document category"
            className="bg-ink border border-rule rounded px-3 py-2 text-text"
          >
            <option value="">All Document Categories</option>
            {DOCUMENT_TYPES.map((t) => (
              <option key={t.value} value={t.value}>
                {t.label}
              </option>
            ))}
          </select>

          <select
            value={sourceClassification}
            onChange={(e) => setSourceClassification(e.target.value)}
            aria-label="Filter by source classification"
            className="bg-ink border border-rule rounded px-3 py-2 text-text"
          >
            <option value="">All Source Classifications</option>
            {SOURCE_CLASSIFICATIONS.map((s) => (
              <option key={s.value} value={s.value}>
                {s.label}
              </option>
            ))}
          </select>

          <select
            value={collectionId}
            onChange={(e) => setCollectionId(e.target.value)}
            aria-label="Filter by collection"
            className="bg-ink border border-rule rounded px-3 py-2 text-text"
          >
            <option value="">All Collections</option>
            {(data?.collections || []).map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>

          <select
            value={sort}
            onChange={(e) => setSort(e.target.value)}
            aria-label="Sort results"
            className="bg-ink border border-rule rounded px-3 py-2 text-text"
          >
            <option value="relevance">Sort: Relevance</option>
            <option value="date_asc">Sort: Historical Date (Oldest)</option>
            <option value="date_desc">Sort: Historical Date (Newest)</option>
          </select>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-1 text-xs">
          <div className="flex flex-wrap items-center gap-3">
            <label className="inline-flex items-center gap-1.5 text-text-dim">
              <span>From:</span>
              <input
                type="date"
                value={dateFrom}
                onChange={(e) => setDateFrom(e.target.value)}
                className="bg-ink border border-rule rounded px-2 py-1 text-text"
              />
            </label>
            <label className="inline-flex items-center gap-1.5 text-text-dim">
              <span>To:</span>
              <input
                type="date"
                value={dateTo}
                onChange={(e) => setDateTo(e.target.value)}
                className="bg-ink border border-rule rounded px-2 py-1 text-text"
              />
            </label>
            <label className="inline-flex items-center gap-2 text-paper-dim cursor-pointer">
              <input
                type="checkbox"
                checked={fuzzy}
                onChange={(e) => setFuzzy(e.target.checked)}
                className="accent-stamp"
              />
              <span>Fuzzy matching (historical spelling variations)</span>
            </label>
          </div>

          <button
            type="button"
            onClick={resetFilters}
            className="font-type uppercase text-text-dim hover:text-text underline cursor-pointer"
          >
            Reset Filters
          </button>
        </div>
      </form>

      {error && (
        <div role="alert" className="p-4 rounded bg-stamp/15 border border-stamp text-sm text-text">
          {error}
        </div>
      )}

      {/* Results Header & Counts (Grouped by Collection & Document) */}
      {data && (() => {
        const { uniqueDocs, groups } = groupResultsByCollectionAndDocument(
          data.results || [],
          data.collections || []
        );
        const hasSearchQuery = Boolean(q.trim());

        return (
          <div className="space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-2 font-type text-xs text-text-dim">
              <div>
                Showing <strong className="text-text">{uniqueDocs.length}</strong>{' '}
                document{uniqueDocs.length === 1 ? '' : 's'} ({data.results?.length || 0} page
                {(data.results?.length || 0) === 1 ? '' : 's'})
                {hasSearchQuery && (
                  <>
                    {' '}· <span className="text-emerald-300">{data.exactCount || 0} exact</span> ·{' '}
                    <span className="text-amber-300">{data.approximateCount || 0} approximate</span>
                  </>
                )}
              </div>
              <span>Exhaustive Approved Corpus Search · {data.latencyMs} ms</span>
            </div>

            {uniqueDocs.length === 0 ? (
              <div className="bg-ink-2 border border-rule rounded-[6px] p-10 text-center space-y-2">
                <p className="font-display font-bold text-text">No matching approved documents found.</p>
                <p className="text-sm text-text-dim">
                  Try broadening your keywords, removing date filters, or enabling fuzzy matching for historical spellings.
                </p>
              </div>
            ) : (
              <div className="space-y-7">
                {groups.map((group) => (
                  <div key={group.key} className="space-y-3">
                    {/* Collection Section Header */}
                    <div className="flex items-center justify-between gap-3 border-b border-rule pb-2">
                      <h3 className="font-type text-xs uppercase tracking-[0.16em] text-paper flex items-center gap-2">
                        <span className="inline-block w-2 h-2 rounded-full bg-stamp" />
                        <span>{group.collectionName}</span>
                      </h3>
                      <span className="font-type text-[0.66rem] uppercase text-text-dim">
                        {group.documents.length} document{group.documents.length === 1 ? '' : 's'}
                      </span>
                    </div>

                    {/* One Card Per Document */}
                    <div className="space-y-3">
                      {group.documents.map((doc) => {
                        const targetPage = hasSearchQuery ? doc.best_page_number : doc.pages[0] || 1;
                        const baseUrl = `/archive/document/${doc.document_id}?page=${targetPage}`;
                        const viewerHref = hasSearchQuery
                          ? `${baseUrl}&highlight=${encodeURIComponent(q.replace(/"/g, '').trim())}`
                          : baseUrl;

                        return (
                          <article
                            key={doc.document_id}
                            className="bg-ink-2 border border-rule hover:border-paper-dim rounded-[6px] p-5 transition-colors"
                          >
                            <div className="flex flex-wrap items-start justify-between gap-3">
                              <div className="min-w-0 flex-1">
                                <div className="flex flex-wrap items-center gap-2 mb-1">
                                  {hasSearchQuery && doc.match_type === 'exact' && (
                                    <span className="px-2 py-0.5 rounded bg-emerald-950/70 border border-emerald-700/70 text-emerald-300 font-type text-[0.62rem] uppercase">
                                      Exact Match
                                    </span>
                                  )}
                                  {hasSearchQuery && doc.match_type === 'approximate' && (
                                    <span className="px-2 py-0.5 rounded bg-amber-950/70 border border-amber-700/70 text-amber-300 font-type text-[0.62rem] uppercase">
                                      Approximate Match
                                    </span>
                                  )}
                                  <span className="px-2 py-0.5 rounded bg-ink border border-rule text-paper-dim font-type text-[0.62rem] uppercase">
                                    {String(doc.source_classification || '').replace(/_/g, ' ')}
                                  </span>
                                  <span className="font-type text-[0.66rem] text-text-dim">
                                    {doc.document_date_raw || 'Date unverified'} ·{' '}
                                    {hasSearchQuery
                                      ? doc.pages.length > 1
                                        ? `Matched on pages ${doc.pages.join(', ')}`
                                        : `Matched on Page ${doc.pages[0]}`
                                      : `${doc.pages.length} page${doc.pages.length === 1 ? '' : 's'}`}
                                  </span>
                                </div>

                                <h4 className="font-display font-bold text-lg text-text">
                                  <Link href={viewerHref} className="hover:text-paper transition-colors">
                                    {doc.display_title}
                                  </Link>
                                </h4>
                              </div>

                              <Link
                                href={viewerHref}
                                className="px-3.5 py-2 text-xs font-type uppercase bg-ink border border-rule hover:border-stamp text-paper rounded shrink-0"
                              >
                                {hasSearchQuery && targetPage > 1
                                  ? `Open Document (p.${targetPage}) →`
                                  : 'Open Document →'}
                              </Link>
                            </div>

                            {doc.best_excerpt && (
                              <p className="text-sm text-text-dim mt-2.5 leading-relaxed font-body">
                                {renderHighlightedExcerpt(doc.best_excerpt)}
                              </p>
                            )}
                          </article>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        );
      })()}
    </section>
  );
}
