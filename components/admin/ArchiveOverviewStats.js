function formatBytes(bytes = 0) {
  if (!bytes || bytes < 1024) return `${bytes || 0} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export default function ArchiveOverviewStats({ overview, onSelectQuickFilter }) {
  if (!overview) return null;
  const { metrics, recentActivity, system } = overview;

  const cards = [
    { label: 'Total Documents', value: metrics.totalDocuments, filter: null, accent: 'text-text' },
    { label: 'Total Pages', value: metrics.totalPages, filter: null, accent: 'text-text' },
    { label: 'Awaiting Review', value: metrics.awaitingReview, filter: { reviewStatus: 'needs_attention' }, accent: 'text-paper' },
    { label: 'Processing', value: metrics.processing, filter: { ocrStatus: 'processing' }, accent: 'text-paper-dim' },
    { label: 'Failed', value: metrics.failed, filter: { ocrStatus: 'failed' }, accent: metrics.failed > 0 ? 'text-stamp' : 'text-text-dim' },
    { label: 'Duplicates', value: metrics.duplicates, filter: { duplicatesOnly: true }, accent: 'text-text-dim' },
    { label: 'Published', value: metrics.published, filter: { publicationStatus: 'published' }, accent: 'text-emerald-400' },
    { label: 'Private', value: metrics.private, filter: { publicationStatus: 'private' }, accent: 'text-paper-dim' },
    { label: 'Indexed (AI)', value: metrics.totalIndexed, filter: null, accent: 'text-text' },
    { label: 'Storage Used', value: formatBytes(metrics.storageBytes), filter: null, accent: 'text-text' },
    { label: 'Est. AI Cost', value: `$${Number(metrics.estimatedAiCostUsd || 0).toFixed(4)}`, filter: null, accent: 'text-paper' },
    { label: 'Active Jobs', value: metrics.activeJobs, filter: null, accent: 'text-text-dim' },
  ];

  return (
    <section aria-label="Archive overview metrics" className="space-y-6">
      {/* System Mode Banner */}
      <div className="flex flex-wrap items-center justify-between gap-3 bg-ink-2 border border-rule rounded-[6px] px-4 py-3 text-xs font-type">
        <div className="flex flex-wrap items-center gap-3">
          <span
            className={`px-2.5 py-1 rounded uppercase tracking-[0.12em] ${
              system.providerMode === 'live'
                ? 'bg-emerald-900/50 text-emerald-300 border border-emerald-700'
                : 'bg-paper/15 text-paper border border-paper-dim/40'
            }`}
          >
            MODE: {system.providerMode.toUpperCase()}
          </span>
          <span className="text-text-dim">
            DB: <strong className="text-text">{system.useSupabase ? 'Supabase PG' : 'Local JSON'}</strong>
          </span>
          <span className="text-text-dim">
            Storage: <strong className="text-text">{system.useGcs ? 'Google Cloud Storage' : 'Local Private/Public FS'}</strong>
          </span>
          <span className="text-text-dim">
            OCR: <strong className="text-text">{system.useDocumentAi ? 'Document AI Enterprise' : 'Mock OCR'}</strong>
          </span>
          <span className="text-text-dim">
            Models: <strong className="text-text">{system.models.flash}</strong>
          </span>
        </div>
        <span className="text-text-dim">
          Public Preview: <strong className="text-text">{system.publicPreviewEnabled ? 'ON' : 'OFF (Private)'}</strong>
        </span>
      </div>

      {/* 12 KPI Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
        {cards.map((card) => (
          <button
            key={card.label}
            type="button"
            disabled={!card.filter}
            onClick={() => card.filter && onSelectQuickFilter(card.filter)}
            className={`text-left bg-ink-2 border border-rule rounded-[6px] p-4 transition ${
              card.filter ? 'hover:border-paper-dim cursor-pointer' : 'cursor-default'
            }`}
          >
            <div className="font-type text-[0.65rem] uppercase tracking-[0.14em] text-text-dim">
              {card.label}
            </div>
            <div className={`font-display font-black text-2xl mt-1.5 ${card.accent}`}>
              {card.value}
            </div>
          </button>
        ))}
      </div>

      {/* Recent Processing Activity */}
      <div className="bg-ink-2 border border-rule rounded-[6px] p-5">
        <div className="flex items-center justify-between mb-3">
          <h2 className="font-type text-xs uppercase tracking-[0.18em] text-paper-dim">
            Recent Processing Activity
          </h2>
          <span className="font-type text-[0.68rem] text-text-dim">
            Latest {recentActivity?.length || 0} events
          </span>
        </div>
        {!recentActivity || recentActivity.length === 0 ? (
          <p className="text-sm text-text-dim">No processing activity recorded yet.</p>
        ) : (
          <ul className="divide-y divide-rule/60 max-h-56 overflow-y-auto">
            {recentActivity.slice(0, 8).map((ev) => (
              <li key={ev.id} className="py-2 flex items-start justify-between gap-4 text-xs">
                <div className="flex items-start gap-2.5 min-w-0">
                  <span
                    className={`mt-0.5 inline-block px-1.5 py-0.5 rounded font-type uppercase text-[0.62rem] shrink-0 ${
                      ev.level === 'error'
                        ? 'bg-stamp/25 text-stamp border border-stamp/50'
                        : ev.level === 'warn'
                        ? 'bg-amber-900/40 text-amber-300 border border-amber-700/60'
                        : 'bg-ink text-text-dim border border-rule'
                    }`}
                  >
                    {ev.stage}
                  </span>
                  <span className="text-text leading-snug">{ev.message}</span>
                </div>
                <time className="text-text-dim font-type text-[0.65rem] shrink-0">
                  {ev.created_at ? new Date(ev.created_at).toLocaleString() : ''}
                </time>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
