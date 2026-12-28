import Head from 'next/head';
import Link from 'next/link';
import { useRouter } from 'next/router';
import { useEffect, useState } from 'react';

function highlightPassage(text, term) {
  const raw = String(text || '');
  const cleanTerm = String(term || '').trim();
  if (!cleanTerm || cleanTerm.length < 2) return raw;

  const escaped = cleanTerm.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const parts = raw.split(new RegExp(`(${escaped})`, 'gi'));
  return parts.map((part, idx) =>
    part.toLowerCase() === cleanTerm.toLowerCase() ? (
      <mark key={idx} className="bg-stamp/35 text-paper px-1 rounded">
        {part}
      </mark>
    ) : (
      part
    )
  );
}

export default function ArchiveDocumentViewerPage() {
  const router = useRouter();
  const { id, page: pageQuery, highlight } = router.query;

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [doc, setDoc] = useState(null);
  const [pages, setPages] = useState([]);
  const [activePageNum, setActivePageNum] = useState(1);
  const [viewMode, setViewMode] = useState('side_by_side'); // 'scan' | 'transcription' | 'side_by_side'
  const [zoom, setZoom] = useState(1);

  useEffect(() => {
    if (!router.isReady || !id) return;
    setLoading(true);
    setError('');

    fetch(`/api/archive/document/${encodeURIComponent(id)}`)
      .then(async (res) => {
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Document unavailable.');
        setDoc(data.document);
        setPages(data.pages || []);
        const requested = Number(pageQuery);
        const hasRequested = (data.pages || []).some((p) => p.page_number === requested);
        setActivePageNum(hasRequested ? requested : data.pages?.[0]?.page_number || 1);
      })
      .catch((err) => setError(err.message))
      .finally(() => setLoading(false));
  }, [router.isReady, id, pageQuery]);

  const activePage = pages.find((p) => p.page_number === activePageNum) || pages[0] || null;

  const selectPage = (num) => {
    setActivePageNum(num);
    if (id) {
      const nextQuery = { id, page: num };
      if (highlight) nextQuery.highlight = highlight;
      router.replace({ pathname: '/archive/document/[id]', query: nextQuery }, undefined, {
        shallow: true,
      });
    }
  };

  return (
    <>
      <Head>
        <title>
          {doc ? `${doc.display_title} | Ask Fred Archive` : 'Archival Document Viewer | Confidence of The Mob'}
        </title>
        <meta name="robots" content="noindex, follow" />
      </Head>

      <main className="max-w-[1320px] mx-auto px-4 sm:px-6 py-10 space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Link
            href="/ask-fred"
            className="font-type text-xs uppercase tracking-[0.14em] text-paper-dim hover:text-text underline underline-offset-4"
          >
            ← Back to Ask Fred Research
          </Link>
          {doc && (
            <span className="font-type text-[0.68rem] uppercase text-text-dim">
              Archive ID: {doc.id.slice(0, 8)} · {pages.length} Approved Page(s)
            </span>
          )}
        </div>

        {loading ? (
          <div className="bg-ink-2 border border-rule rounded-[6px] p-16 text-center font-type text-sm text-text-dim">
            Retrieving verified archival document…
          </div>
        ) : error ? (
          <div className="bg-ink-2 border border-rule rounded-[6px] p-10 text-center space-y-3">
            <span className="stamp text-xs">Restricted or Unavailable</span>
            <p className="text-text text-base mt-2">{error}</p>
            <Link href="/ask-fred" className="btn btn-primary inline-block mt-3 text-xs">
              Return to Ask Fred
            </Link>
          </div>
        ) : (
          <>
            {/* Document Header */}
            <header className="bg-ink-2 border border-rule rounded-[6px] p-6 space-y-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className="px-2.5 py-0.5 rounded bg-stamp/20 border border-stamp/60 text-stamp font-type text-[0.65rem] uppercase">
                  {String(doc.source_classification || '').replace(/_/g, ' ')}
                </span>
                <span className="px-2.5 py-0.5 rounded bg-ink border border-rule text-paper-dim font-type text-[0.65rem] uppercase">
                  {String(doc.document_type || '').replace(/_/g, ' ')}
                </span>
                <span className="font-type text-xs text-text-dim">
                  {doc.document_date_raw || 'Date unverified'}
                  {doc.date_precision && doc.date_precision !== 'unknown'
                    ? ` (${doc.date_precision})`
                    : ''}
                </span>
                {doc.redaction_applied && (
                  <span className="px-2.5 py-0.5 rounded bg-paper/15 border border-paper-dim/50 text-paper font-type text-[0.64rem] uppercase">
                    Redacted for Privacy
                  </span>
                )}
                {doc.is_synthetic && (
                  <span className="px-2.5 py-0.5 rounded bg-amber-950/60 border border-amber-700 text-amber-300 font-type text-[0.64rem] uppercase">
                    Synthetic Dev Fixture
                  </span>
                )}
              </div>

              <h1 className="font-display font-black text-2xl sm:text-3xl text-text">
                {doc.display_title}
              </h1>

              {doc.description && (
                <p className="text-sm text-text-dim max-w-3xl leading-relaxed">{doc.description}</p>
              )}

              {/* Approved Metadata Tags */}
              {(doc.approved_metadata?.people?.length > 0 ||
                doc.approved_metadata?.organizations?.length > 0 ||
                doc.approved_metadata?.locations?.length > 0) && (
                <div className="pt-3 border-t border-rule/70 flex flex-wrap gap-x-6 gap-y-2 text-xs">
                  {doc.approved_metadata?.people?.length > 0 && (
                    <div>
                      <span className="font-type uppercase text-text-dim mr-1.5">People:</span>
                      <span className="text-paper">{doc.approved_metadata.people.join(', ')}</span>
                    </div>
                  )}
                  {doc.approved_metadata?.organizations?.length > 0 && (
                    <div>
                      <span className="font-type uppercase text-text-dim mr-1.5">Organizations:</span>
                      <span className="text-paper">
                        {doc.approved_metadata.organizations.join(', ')}
                      </span>
                    </div>
                  )}
                  {doc.approved_metadata?.locations?.length > 0 && (
                    <div>
                      <span className="font-type uppercase text-text-dim mr-1.5">Locations:</span>
                      <span className="text-paper">{doc.approved_metadata.locations.join(', ')}</span>
                    </div>
                  )}
                </div>
              )}
            </header>

            {/* Viewer Toolbar: Page Switcher, View Mode Toggle, Zoom */}
            <div className="bg-ink-2 border border-rule rounded-[6px] px-4 py-3 flex flex-wrap items-center justify-between gap-3">
              {/* Page Controls */}
              <div className="flex items-center gap-1.5 overflow-x-auto">
                <span className="font-type text-[0.66rem] uppercase text-text-dim mr-1">Page:</span>
                {pages.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => selectPage(p.page_number)}
                    className={`px-2.5 py-1 rounded text-xs font-type border cursor-pointer ${
                      p.page_number === activePage?.page_number
                        ? 'bg-paper text-ink border-paper font-bold'
                        : 'bg-ink text-text-dim border-rule hover:text-text'
                    }`}
                  >
                    {p.page_number}
                  </button>
                ))}
              </div>

              {/* View Mode Switcher */}
              <div className="flex items-center gap-1.5">
                {[
                  { id: 'side_by_side', label: 'Side-by-Side' },
                  { id: 'scan', label: 'Scan Only' },
                  { id: 'transcription', label: 'Transcription' },
                ].map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => setViewMode(m.id)}
                    className={`px-2.5 py-1 rounded text-xs font-type uppercase border cursor-pointer ${
                      viewMode === m.id
                        ? 'bg-stamp border-stamp text-white'
                        : 'bg-ink border-rule text-text-dim hover:text-text'
                    }`}
                  >
                    {m.label}
                  </button>
                ))}
              </div>

              {/* Zoom Controls */}
              {viewMode !== 'transcription' && (
                <div className="flex items-center gap-1.5 text-xs font-type">
                  <button
                    type="button"
                    onClick={() => setZoom((z) => Math.max(0.6, Number((z - 0.2).toFixed(1))))}
                    aria-label="Zoom out"
                    className="px-2 py-1 border border-rule rounded text-text-dim hover:text-text cursor-pointer"
                  >
                    −
                  </button>
                  <span className="w-11 text-center text-text-dim">{Math.round(zoom * 100)}%</span>
                  <button
                    type="button"
                    onClick={() => setZoom((z) => Math.min(2.2, Number((z + 0.2).toFixed(1))))}
                    aria-label="Zoom in"
                    className="px-2 py-1 border border-rule rounded text-text-dim hover:text-text cursor-pointer"
                  >
                    +
                  </button>
                </div>
              )}
            </div>

            {/* Viewer Panes */}
            {activePage && (
              <div
                className={`grid gap-6 ${
                  viewMode === 'side_by_side' ? 'grid-cols-1 lg:grid-cols-2' : 'grid-cols-1'
                }`}
              >
                {viewMode !== 'transcription' && (
                  <div className="bg-[#110e0c] border border-rule rounded-[6px] p-4 overflow-auto max-h-[78vh] flex flex-col">
                    {doc.approved_pdf_url ? (
                      <iframe
                        key={`${doc.id}-p${activePage.page_number}`}
                        src={`${doc.approved_pdf_url}#page=${activePage.page_number}&view=FitH`}
                        title={`${doc.display_title} — Page ${activePage.page_number} archival scan`}
                        className="w-full flex-1 min-h-[68vh] rounded border border-rule bg-[#1a1613]"
                      />
                    ) : activePage.image_url ? (
                      <div className="flex justify-center">
                        <img
                          src={activePage.image_url}
                          alt={`${doc.display_title} — Page ${activePage.page_number}`}
                          style={{ width: `${Math.round(zoom * 100)}%`, maxWidth: 'none' }}
                          className="rounded border border-rule shadow-xl bg-paper"
                        />
                      </div>
                    ) : (
                      <div className="py-16 text-center text-sm text-text-dim font-type">
                        Original scan image is not attached to this text document — view the approved transcription.
                      </div>
                    )}
                  </div>
                )}

                {viewMode !== 'scan' && (
                  <div className="bg-ink-2 border border-rule rounded-[6px] p-6 overflow-auto max-h-[78vh]">
                    <div className="flex items-center justify-between gap-2 pb-3 mb-4 border-b border-rule">
                      <span className="font-type text-xs uppercase tracking-[0.14em] text-paper-dim">
                        Approved Archival Transcription · Page {activePage.page_number}
                      </span>
                      {highlight && (
                        <span className="font-type text-[0.66rem] text-stamp">
                          Highlighting: &ldquo;{highlight}&rdquo;
                        </span>
                      )}
                    </div>
                    <div className="whitespace-pre-wrap font-mono text-xs sm:text-sm text-text leading-relaxed">
                      {highlightPassage(activePage.approved_transcription, highlight)}
                    </div>
                  </div>
                )}
              </div>
            )}
          </>
        )}
      </main>
    </>
  );
}
