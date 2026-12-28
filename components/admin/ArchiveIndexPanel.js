import { useCallback, useEffect, useState } from 'react';

export default function ArchiveIndexPanel({ onIndexChanged }) {
  const [loading, setLoading] = useState(true);
  const [indexStatus, setIndexStatus] = useState(null);
  const [usage, setUsage] = useState(null);
  const [rebuilding, setRebuilding] = useState(false);
  const [notice, setNotice] = useState('');

  // Retrieval & citation tester state
  const [testMode, setTestMode] = useState('ask_fred'); // 'ask_fred' | 'search_box'
  const [query, setQuery] = useState('What do the records say about Maverick Square in East Boston?');
  const [fuzzy, setFuzzy] = useState(true);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState(null);

  const loadStatus = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/admin/archive/index/status');
      if (res.ok) {
        const data = await res.json();
        setIndexStatus(data.indexStatus);
        setUsage(data.usage);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadStatus();
  }, [loadStatus]);

  const handleRebuildAll = async () => {
    setRebuilding(true);
    setNotice('');
    try {
      const res = await fetch('/api/admin/archive/index/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'rebuild_all' }),
      });
      const data = await res.json();
      if (res.ok) {
        const deletedStoresCount = Array.isArray(data.duplicateStoresDeleted)
          ? data.duplicateStoresDeleted.length
          : 0;
        const deletedDocsCount = Number(data.storeDocumentsDeleted || 0);
        const errNote =
          Array.isArray(data.deleteErrors) && data.deleteErrors.length > 0
            ? ` · ${data.deleteErrors.length} delete error(s): ${data.deleteErrors[0]}`
            : '';
        setNotice(
          `Index rebuilt without OCR: ${data.succeeded}/${data.totalProcessed} approved doc(s) indexed · ${deletedDocsCount} old version(s) deleted from store · ${deletedStoresCount} extra store(s) deleted${errNote}`
        );
        await loadStatus();
        onIndexChanged?.();
      } else {
        setNotice(data.error || 'Rebuild failed.');
      }
    } finally {
      setRebuilding(false);
    }
  };

  const handleRunTest = async (e) => {
    e.preventDefault();
    if (!query.trim()) return;
    setTesting(true);
    setTestResult(null);
    try {
      const res = await fetch('/api/admin/archive/index/test-retrieval', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode: testMode,
          question: query.trim(),
          fuzzy,
        }),
      });
      const data = await res.json();
      setTestResult(data);
      await loadStatus();
    } finally {
      setTesting(false);
    }
  };

  if (loading) {
    return (
      <div className="bg-ink-2 border border-rule rounded-[6px] p-8 text-center font-type text-xs text-text-dim">
        Loading File Search index &amp; cost telemetry…
      </div>
    );
  }

  return (
    <section aria-label="AI search index and cost monitoring" className="space-y-6">
      {/* Index Store & Spend Cap Summary */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-ink-2 border border-rule rounded-[6px] p-5 space-y-4">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 className="font-display font-bold text-lg text-text">
                Gemini File Search Store
              </h2>
              <p className="font-type text-[0.68rem] text-text-dim mt-0.5 break-all">
                {indexStatus?.storeId || 'Not initialized'} · {indexStatus?.embeddingModel}
              </p>
            </div>
            <button
              type="button"
              disabled={rebuilding}
              onClick={handleRebuildAll}
              className="btn btn-primary py-2 px-3.5 text-xs shrink-0 cursor-pointer disabled:opacity-40"
            >
              {rebuilding ? 'Rebuilding…' : 'Rebuild Index (No OCR)'}
            </button>
          </div>

          <div className="grid grid-cols-3 gap-3 text-center">
            <div className="bg-ink border border-rule rounded p-3">
              <div className="font-type text-[0.62rem] uppercase text-text-dim">Approved</div>
              <div className="font-display font-black text-xl text-text mt-0.5">
                {indexStatus?.approvedPublishedCount ?? 0}
              </div>
            </div>
            <div className="bg-ink border border-rule rounded p-3">
              <div className="font-type text-[0.62rem] uppercase text-text-dim">Indexed</div>
              <div className="font-display font-black text-xl text-emerald-400 mt-0.5">
                {indexStatus?.indexedCount ?? 0}
              </div>
            </div>
            <div className="bg-ink border border-rule rounded p-3">
              <div className="font-type text-[0.62rem] uppercase text-text-dim">Pending</div>
              <div className="font-display font-black text-xl text-amber-300 mt-0.5">
                {indexStatus?.pendingOrStaleCount ?? 0}
              </div>
            </div>
          </div>

          {notice && (
            <p role="status" className="text-xs font-type text-paper bg-ink border border-paper-dim/40 rounded p-2.5">
              {notice}
            </p>
          )}

          {/* Live Gemini Store & Document Inventory */}
          <div className="pt-2 border-t border-rule/70 space-y-2 text-[0.68rem] font-type">
            <div>
              <span className="uppercase text-text-dim">
                Live Stores on API Key
                {indexStatus?.liveStoresError
                  ? ' (Error)'
                  : ` (${indexStatus?.liveStores?.length ?? 0})`}
                :
              </span>
              {indexStatus?.liveStoresError ? (
                <p role="alert" className="mt-1 text-red-400 break-words">
                  {indexStatus.liveStoresError}
                </p>
              ) : (
                <ul className="mt-1 space-y-0.5 text-paper-dim">
                  {(indexStatus?.liveStores || []).map((s) => (
                    <li key={s.name} className="truncate">
                      {s.name === indexStatus.storeId ? '● ' : '○ '}
                      <span className={s.name === indexStatus.storeId ? 'text-emerald-300' : 'text-amber-300'}>
                        {s.name}
                      </span>
                      {s.displayName ? ` (${s.displayName})` : ''}
                    </li>
                  ))}
                </ul>
              )}
            </div>
            <div>
              <span className="uppercase text-text-dim">
                Live Documents in Active Store
                {indexStatus?.liveStoreDocumentsError
                  ? ' (Error)'
                  : ` (${indexStatus?.liveStoreDocuments?.length ?? 0})`}
                :
              </span>
              {indexStatus?.liveStoreDocumentsError ? (
                <p role="alert" className="mt-1 text-red-400 break-words">
                  {indexStatus.liveStoreDocumentsError}
                </p>
              ) : (
                <ul className="mt-1 space-y-0.5 text-paper-dim max-h-28 overflow-y-auto">
                  {(indexStatus?.liveStoreDocuments || []).map((d) => (
                    <li key={d.name} className="truncate">
                      ■ <span className="text-text">{d.displayName || d.name}</span>{' '}
                      <span className="text-text-dim">({d.name.split('/').pop()})</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </div>

        {/* Daily Spend Cap & Usage Monitoring */}
        <div className="bg-ink-2 border border-rule rounded-[6px] p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="font-display font-bold text-lg text-text">
              AI Spend Cap &amp; Telemetry
            </h2>
            <span className="font-type text-[0.68rem] uppercase text-paper-dim">
              Cache Epoch #{usage?.cacheEpoch ?? 1}
            </span>
          </div>

          <div>
            <div className="flex justify-between text-xs font-type mb-1.5">
              <span className="text-text-dim">Today&apos;s Est. Spend</span>
              <span className="text-paper">
                ${Number(usage?.todaySpendUsd || 0).toFixed(4)} / ${Number(usage?.dailySpendCapUsd || 5).toFixed(2)} cap
              </span>
            </div>
            <div className="h-2 bg-ink rounded overflow-hidden border border-rule">
              <div
                className={`h-full ${
                  (usage?.spendCapPercent || 0) >= 85 ? 'bg-stamp' : 'bg-emerald-500'
                }`}
                style={{ width: `${Math.max(2, usage?.spendCapPercent || 0)}%` }}
              />
            </div>
          </div>

          <div className="grid grid-cols-3 gap-3 text-center text-xs">
            <div className="bg-ink border border-rule rounded p-2.5">
              <div className="font-type text-[0.62rem] uppercase text-text-dim">30d Spend</div>
              <div className="font-display font-bold text-base text-text mt-0.5">
                ${Number(usage?.last30DaysSpendUsd || 0).toFixed(4)}
              </div>
            </div>
            <div className="bg-ink border border-rule rounded p-2.5">
              <div className="font-type text-[0.62rem] uppercase text-text-dim">30d Queries</div>
              <div className="font-display font-bold text-base text-text mt-0.5">
                {usage?.queries30d ?? 0}
              </div>
            </div>
            <div className="bg-ink border border-rule rounded p-2.5">
              <div className="font-type text-[0.62rem] uppercase text-text-dim">Avg Latency</div>
              <div className="font-display font-bold text-base text-paper mt-0.5">
                {usage?.avgQaLatencyMs ?? 0} ms
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Interactive Admin Retrieval & Citation Verification Tester */}
      <div className="bg-ink-2 border border-rule rounded-[6px] p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="font-display font-bold text-lg text-text">
              Private Retrieval &amp; Citation Verification Lab
            </h3>
            <p className="text-xs text-text-dim">
              Verify grounded answers, server-side citation checks, and Mode B archive search before public launch.
            </p>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setTestMode('ask_fred')}
              className={`px-3 py-1.5 rounded text-xs font-type uppercase border cursor-pointer ${
                testMode === 'ask_fred'
                  ? 'bg-stamp border-stamp text-white'
                  : 'bg-ink border-rule text-text-dim hover:text-text'
              }`}
            >
              Mode A · Ask Fred (AI)
            </button>
            <button
              type="button"
              onClick={() => setTestMode('search_box')}
              className={`px-3 py-1.5 rounded text-xs font-type uppercase border cursor-pointer ${
                testMode === 'search_box'
                  ? 'bg-stamp border-stamp text-white'
                  : 'bg-ink border-rule text-text-dim hover:text-text'
              }`}
            >
              Mode B · Search the Box (SQL)
            </button>
          </div>
        </div>

        <form onSubmit={handleRunTest} className="flex flex-wrap gap-2.5">
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={
              testMode === 'ask_fred'
                ? 'Ask a historical question (e.g. What happened near Maverick Square?)'
                : 'Keyword or "exact phrase" (e.g. "Maverick Square" or Bartolo)'
            }
            className="flex-1 min-w-[260px] bg-ink border border-rule rounded px-3.5 py-2.5 text-sm text-text"
          />
          {testMode === 'search_box' && (
            <label className="inline-flex items-center gap-1.5 text-xs text-text-dim px-2 cursor-pointer">
              <input
                type="checkbox"
                checked={fuzzy}
                onChange={(e) => setFuzzy(e.target.checked)}
                className="accent-stamp"
              />
              Fuzzy matching
            </label>
          )}
          <button
            type="submit"
            disabled={testing || !query.trim()}
            className="btn btn-primary py-2.5 px-5 text-xs cursor-pointer disabled:opacity-40"
          >
            {testing ? 'Testing…' : 'Run Verification Query'}
          </button>
        </form>

        {/* Test Output */}
        {testResult && testResult.mode === 'ask_fred' && (
          <div className="bg-ink border border-rule rounded p-4 space-y-4">
            {testResult.error ? (
              <p className="text-sm text-stamp">{testResult.error}</p>
            ) : (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2 text-[0.68rem] font-type uppercase text-text-dim border-b border-rule pb-2">
                  <span>
                    Model: <strong className="text-paper">{testResult.meta?.model}</strong> · Provider:{' '}
                    <strong className="text-text">{testResult.meta?.provider}</strong>
                  </span>
                  <span>
                    {testResult.meta?.latencyMs} ms · Est. ${Number(testResult.meta?.estimatedCostUsd || 0).toFixed(5)}
                    {testResult.cached ? ' · CACHED' : ''}
                  </span>
                </div>

                <div className="whitespace-pre-wrap text-sm text-text leading-relaxed font-body">
                  {testResult.answer}
                </div>

                <div className="border-t border-rule pt-3 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-type text-[0.68rem] uppercase text-paper-dim">
                      Server-Verified Citations ({testResult.citations?.length || 0})
                    </span>
                    <span className="font-type text-[0.65rem] text-emerald-300">
                      Quotes checked: {testResult.validation?.quotesChecked ?? 0} · Unverified: {testResult.validation?.unverifiedQuotes?.length ?? 0} · Dropped private/invalid: {testResult.validation?.droppedSourcesCount ?? 0}
                    </span>
                  </div>
                  {testResult.validation?.droppedSources?.length > 0 && (
                    <div className="bg-amber-950/25 border border-amber-700/60 rounded p-2.5 text-[0.7rem] font-type space-y-1">
                      <span className="uppercase text-amber-300 block">
                        Dropped Chunk Diagnostics ({testResult.validation.droppedSources.length}):
                      </span>
                      {testResult.validation.droppedSources.map((ds, i) => (
                        <div key={i} className="text-text-dim">
                          [{ds.reason}] title=&ldquo;{ds.displayTitle || 'none'}&rdquo; · &ldquo;{ds.snippet}&rdquo;
                        </div>
                      ))}
                    </div>
                  )}
                  {testResult.citations?.length > 0 ? (
                    <ul className="space-y-2">
                      {testResult.citations.map((c, idx) => (
                        <li key={idx} className="bg-ink-2 border border-rule rounded p-3 text-xs">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <strong className="text-paper">{c.document_title}</strong>
                            <span className="font-type text-[0.65rem] text-text-dim uppercase">
                              {c.page_verified ? `Page ${c.page_number} (Verified)` : 'Document-level'} · {c.source_classification.replace(/_/g, ' ')}
                            </span>
                          </div>
                          <p className="text-text-dim mt-1">{c.excerpt}</p>
                          <div className="font-type text-[0.65rem] text-stamp mt-1">{c.internal_url}</div>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="text-xs text-text-dim">No citations returned (insufficient evidence refusal or rebuild index first).</p>
                  )}
                </div>
              </>
            )}
          </div>
        )}

        {testResult && testResult.mode === 'search_box' && (
          <div className="bg-ink border border-rule rounded p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-type text-text-dim border-b border-rule pb-2">
              <span>
                Found <strong className="text-text">{testResult.totalCount}</strong> page match(es) · Exact:{' '}
                <strong className="text-emerald-300">{testResult.exactCount}</strong> · Approximate:{' '}
                <strong className="text-amber-300">{testResult.approximateCount}</strong>
              </span>
              <span>{testResult.latencyMs} ms ({testResult.provider})</span>
            </div>
            {testResult.results?.length === 0 ? (
              <p className="text-xs text-text-dim">No approved published pages matched your query.</p>
            ) : (
              <ul className="space-y-2">
                {testResult.results.map((r) => (
                  <li key={`${r.document_id}-${r.page_number}`} className="bg-ink-2 border border-rule rounded p-3 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <strong className="text-paper">{r.display_title}</strong>
                      <span className="font-type text-[0.64rem] uppercase text-text-dim">
                        {r.match_type} match · Page {r.page_number} · {r.document_date_raw || 'Undated'}
                      </span>
                    </div>
                    <p className="text-text-dim mt-1">{r.excerpt}</p>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
