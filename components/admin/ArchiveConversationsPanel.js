import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { READER_INTEREST_REASONS } from '../../lib/ask-fred/constants';
import SafeMarkdown from '../ask-fred/SafeMarkdown';

const REASON_LABELS = Object.fromEntries(READER_INTEREST_REASONS.map((r) => [r.value, r.label]));

function sourceLabel(source) {
  if (source === 'preset') return 'Preset ($0)';
  if (source === 'admin_lab') return 'Admin Lab';
  if (source === 'admin_preview') return 'Admin Preview';
  if (source === 'public_search_box') return 'Reader';
  return 'Reader';
}

export default function ArchiveConversationsPanel() {
  const [logs, setLogs] = useState([]);
  const [summary, setSummary] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [modeFilter, setModeFilter] = useState('all'); // 'all' | 'ask_fred' | 'search_box'
  const [onlyInsufficient, setOnlyInsufficient] = useState(false);

  const buildQueryParams = useCallback(
    (extra = {}) => {
      const qs = new URLSearchParams({ limit: extra.limit || '75', mode: modeFilter });
      if (search.trim()) qs.set('q', search.trim());
      if (onlyInsufficient) qs.set('insufficient', 'true');
      if (extra.format) qs.set('format', extra.format);
      return qs.toString();
    },
    [search, modeFilter, onlyInsufficient]
  );

  const loadLogs = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await fetch(`/api/admin/archive/conversations?${buildQueryParams()}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to load research logs.');
      setLogs(data.logs || []);
      setSummary(data.summary || null);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, [buildQueryParams]);

  useEffect(() => {
    const t = setTimeout(loadLogs, 150);
    return () => clearTimeout(t);
  }, [loadLogs]);

  const csvHref = `/api/admin/archive/conversations?${buildQueryParams({
    format: 'csv',
    limit: '500',
  })}`;

  return (
    <section aria-label="Visitor questions, Mode B searches, and AI output logs" className="space-y-5">
      {/* Summary Metrics */}
      <div className="grid grid-cols-2 sm:grid-cols-6 gap-3">
        <div className="bg-ink-2 border border-rule rounded-[6px] p-3.5 text-center">
          <div className="font-type text-[0.62rem] uppercase text-text-dim">Mode A Questions</div>
          <div className="font-display font-black text-2xl text-text mt-0.5">
            {summary?.totalQuestions ?? 0}
          </div>
        </div>
        <div className="bg-ink-2 border border-rule rounded-[6px] p-3.5 text-center">
          <div className="font-type text-[0.62rem] uppercase text-text-dim">Answered</div>
          <div className="font-display font-black text-2xl text-emerald-400 mt-0.5">
            {summary?.answeredCount ?? 0}
          </div>
        </div>
        <div className="bg-ink-2 border border-rule rounded-[6px] p-3.5 text-center">
          <div className="font-type text-[0.62rem] uppercase text-text-dim">Mode B Searches</div>
          <div className="font-display font-black text-2xl text-sky-300 mt-0.5">
            {summary?.totalSearches ?? 0}
          </div>
        </div>
        <div className="bg-ink-2 border border-rule rounded-[6px] p-3.5 text-center">
          <div className="font-type text-[0.62rem] uppercase text-text-dim">Archive Gaps</div>
          <div className="font-display font-black text-2xl text-amber-300 mt-0.5">
            {summary?.insufficientCount ?? 0}
          </div>
        </div>
        <div className="bg-ink-2 border border-rule rounded-[6px] p-3.5 text-center">
          <div className="font-type text-[0.62rem] uppercase text-text-dim">Helpful Votes</div>
          <div className="font-display font-black text-2xl text-paper mt-0.5">
            {summary?.helpfulCount ?? 0}
          </div>
        </div>
        <div className="bg-ink-2 border border-rule rounded-[6px] p-3.5 text-center">
          <div className="font-type text-[0.62rem] uppercase text-text-dim">Flagged</div>
          <div className="font-display font-black text-2xl text-stamp mt-0.5">
            {summary?.flaggedCount ?? 0}
          </div>
        </div>
      </div>

      {/* Filters + CSV Export */}
      <div className="bg-ink-2 border border-rule rounded-[6px] p-4 flex flex-wrap items-center gap-3">
        <input
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search emails, names, questions, Mode B queries, answers…"
          aria-label="Search Ask Fred question and search logs"
          className="flex-1 min-w-[220px] bg-ink border border-rule rounded px-3 py-2 text-sm text-text"
        />
        <select
          value={modeFilter}
          onChange={(e) => setModeFilter(e.target.value)}
          aria-label="Filter logs by research mode"
          className="bg-ink border border-rule rounded px-3 py-2 text-xs font-type text-text"
        >
          <option value="all">All Activity (Mode A + B + Presets)</option>
          <option value="ask_fred">Mode A · Ask Fred Only</option>
          <option value="preset">Preset Answers Only ($0)</option>
          <option value="search_box">Mode B · Search the Box Only</option>
        </select>
        <label className="inline-flex items-center gap-2 text-xs font-type text-paper-dim cursor-pointer">
          <input
            type="checkbox"
            checked={onlyInsufficient}
            onChange={(e) => setOnlyInsufficient(e.target.checked)}
            className="accent-stamp"
          />
          <span>Gaps / Zero Results Only</span>
        </label>
        <a
          href={csvHref}
          download
          className="px-3.5 py-2 text-xs font-type uppercase bg-stamp text-white rounded hover:bg-stamp-hover transition"
        >
          Export CSV
        </a>
        <button
          type="button"
          onClick={loadLogs}
          className="px-3 py-2 text-xs font-type uppercase border border-rule rounded text-paper-dim hover:text-text cursor-pointer"
        >
          {loading ? 'Loading…' : 'Refresh'}
        </button>
      </div>

      {error && (
        <p role="alert" className="text-xs font-type text-stamp bg-stamp/10 border border-stamp/40 rounded p-3">
          {error}
        </p>
      )}

      {/* Logs List */}
      {loading && logs.length === 0 ? (
        <div className="bg-ink-2 border border-rule rounded-[6px] p-8 text-center font-type text-xs text-text-dim">
          Loading saved Ask Fred questions and Mode B searches…
        </div>
      ) : logs.length === 0 ? (
        <div className="bg-ink-2 border border-rule rounded-[6px] p-8 text-center font-type text-xs text-text-dim">
          No logged activity matches your filter yet. Ask a question or run a Mode B search on `/ask-fred` to see it appear here.
        </div>
      ) : (
        <div className="space-y-4">
          {logs.map((entry) => {
            const isModeB = entry.entry_type === 'mode_b_search';
            const isPreset = entry.entry_type === 'preset';
            return (
              <article
                key={entry.id}
                className="bg-ink-2 border border-rule rounded-[6px] p-5 space-y-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 text-[0.68rem] font-type text-text-dim border-b border-rule/60 pb-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className={`px-2 py-0.5 rounded border uppercase ${
                        isModeB
                          ? 'bg-sky-950/60 text-sky-300 border-sky-700/60'
                          : isPreset
                          ? 'bg-purple-950/60 text-purple-300 border-purple-700/60'
                          : 'bg-paper/15 text-paper border-paper-dim/50'
                      }`}
                    >
                      {isModeB ? 'Mode B · Search' : isPreset ? 'Preset · $0' : 'Mode A · Ask Fred'}
                    </span>
                    <span
                      className={`px-2 py-0.5 rounded border uppercase ${
                        entry.insufficient_evidence
                          ? 'bg-amber-950/50 text-amber-300 border-amber-700/60'
                          : 'bg-emerald-950/50 text-emerald-300 border-emerald-700/60'
                      }`}
                    >
                      {isModeB
                        ? entry.result_count === 0
                          ? 'Zero Results'
                          : `${entry.result_count} Match${entry.result_count === 1 ? '' : 'es'}`
                        : entry.insufficient_evidence
                        ? 'Insufficient Evidence'
                        : 'Answered'}
                    </span>
                    <span className="px-2 py-0.5 rounded border border-rule bg-ink text-paper-dim uppercase">
                      {sourceLabel(entry.source)}
                    </span>
                    {entry.user_email ? (
                      <span className="text-paper font-semibold">
                        {entry.user_name ? `${entry.user_name} · ` : ''}
                        {entry.user_email}
                      </span>
                    ) : (
                      <span className="text-text-dim">Anonymous</span>
                    )}
                    {entry.interest_reason && (
                      <span className="px-2 py-0.5 rounded border border-paper-dim/40 bg-paper/10 text-paper text-[0.62rem] uppercase">
                        {REASON_LABELS[entry.interest_reason] || entry.interest_reason.replace(/_/g, ' ')}
                      </span>
                    )}
                    {!isModeB && entry.model_used && <span>· {entry.model_used}</span>}
                    {entry.latency_ms != null && <span>· {entry.latency_ms} ms</span>}
                    {entry.estimated_cost_usd > 0 && (
                      <span>· ${Number(entry.estimated_cost_usd).toFixed(5)}</span>
                    )}
                  </div>
                  <span>{new Date(entry.created_at).toLocaleString()}</span>
                </div>

                <div>
                  <div className="font-type text-[0.64rem] uppercase tracking-[0.12em] text-stamp mb-1">
                    {isModeB ? 'Search Query' : 'Prompt'}
                  </div>
                  <p className="text-sm font-semibold text-text">{entry.question}</p>
                </div>

                <div>
                  <div className="font-type text-[0.64rem] uppercase tracking-[0.12em] text-paper-dim mb-1">
                    {isModeB ? 'Search Result Summary' : 'Ask Fred Output'}
                  </div>
                  <div className="bg-ink border border-rule rounded p-3.5 text-sm text-text leading-relaxed">
                    {isModeB ? entry.answer : <SafeMarkdown content={entry.answer} />}
                  </div>
                </div>

                {entry.citations?.length > 0 && (
                  <div>
                    <div className="font-type text-[0.64rem] uppercase tracking-[0.12em] text-text-dim mb-1.5">
                      {isModeB
                        ? `Top Matching Pages (${entry.citations.length})`
                        : `Verified Citations (${entry.citations.length})`}
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {entry.citations.map((c) => (
                        <Link
                          key={c.id}
                          href={c.internal_url || `/archive/document/${c.document_id}`}
                          target="_blank"
                          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded bg-ink border border-rule hover:border-paper-dim text-xs text-paper"
                        >
                          <span className="font-semibold">{c.document_title}</span>
                          <span className="font-type text-[0.64rem] text-emerald-300">
                            {c.page_verified ? `· Page ${c.page_number}` : '· Doc-level'}
                          </span>
                        </Link>
                      ))}
                    </div>
                  </div>
                )}

                {entry.feedback?.length > 0 && (
                  <div className="pt-1 flex flex-wrap items-center gap-2 text-xs">
                    <span className="font-type text-[0.64rem] uppercase text-text-dim">Feedback:</span>
                    {entry.feedback.map((f) => (
                      <span
                        key={f.id}
                        className={`px-2 py-0.5 rounded border font-type text-[0.66rem] uppercase ${
                          f.rating === 'helpful'
                            ? 'bg-emerald-950/40 text-emerald-300 border-emerald-700/60'
                            : 'bg-stamp/15 text-stamp border-stamp/50'
                        }`}
                      >
                        {f.rating}
                        {f.comment ? ` — "${f.comment}"` : ''}
                      </span>
                    ))}
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}
