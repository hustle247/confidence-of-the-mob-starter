import Head from 'next/head';
import { useCallback, useEffect, useState } from 'react';
import AdminLoginGate from '../../components/admin/AdminLoginGate';
import ArchiveConversationsPanel from '../../components/admin/ArchiveConversationsPanel';
import ArchiveIndexPanel from '../../components/admin/ArchiveIndexPanel';
import ArchiveOverviewStats from '../../components/admin/ArchiveOverviewStats';
import ArchivePresetsPanel from '../../components/admin/ArchivePresetsPanel';
import ArchiveUploadPanel from '../../components/admin/ArchiveUploadPanel';
import DocumentReviewModal from '../../components/admin/DocumentReviewModal';
import { DOCUMENT_TYPES } from '../../lib/ask-fred/constants';

function StatusBadge({ label, tone = 'neutral' }) {
  const styles = {
    success: 'bg-emerald-950/60 text-emerald-300 border-emerald-700/60',
    warn: 'bg-amber-950/60 text-amber-300 border-amber-700/60',
    danger: 'bg-stamp/20 text-stamp border-stamp/60',
    paper: 'bg-paper/15 text-paper border-paper-dim/40',
    neutral: 'bg-ink text-text-dim border-rule',
  };
  return (
    <span className={`inline-block px-2 py-0.5 rounded border font-type text-[0.64rem] uppercase tracking-[0.08em] ${styles[tone] || styles.neutral}`}>
      {String(label || '').replace(/_/g, ' ')}
    </span>
  );
}

export default function AdminArchivePage() {
  const [authState, setAuthState] = useState({ loading: true, authenticated: false, user: null, meta: null });
  const [activeTab, setActiveTab] = useState('documents'); // 'documents' | 'upload' | 'jobs'

  const [overview, setOverview] = useState(null);
  const [collections, setCollections] = useState([]);
  const [documents, setDocuments] = useState([]);
  const [jobs, setJobs] = useState([]);
  const [loadingData, setLoadingData] = useState(false);

  // Filters
  const [searchQuery, setSearchQuery] = useState('');
  const [filterPub, setFilterPub] = useState('');
  const [filterReview, setFilterReview] = useState('');
  const [filterOcr, setFilterOcr] = useState('');
  const [filterType, setFilterType] = useState('');
  const [filterCollection, setFilterCollection] = useState('');
  const [duplicatesOnly, setDuplicatesOnly] = useState(false);

  // Selection & Review modal
  const [selectedIds, setSelectedIds] = useState([]);
  const [bulkCollectionId, setBulkCollectionId] = useState('');
  const [bulkBusy, setBulkBusy] = useState(false);
  const [reviewDocumentId, setReviewDocumentId] = useState(null);
  const [resolvedUploadDocIds, setResolvedUploadDocIds] = useState([]);
  const [statusMessage, setStatusMessage] = useState('');

  // Check session
  useEffect(() => {
    fetch('/api/admin/archive/auth')
      .then((r) => r.json())
      .then((data) => {
        setAuthState({
          loading: false,
          authenticated: Boolean(data.authenticated),
          user: data.user || null,
          meta: data,
        });
      })
      .catch(() => {
        setAuthState({ loading: false, authenticated: false, user: null, meta: null });
      });
  }, []);

  const refreshAll = useCallback(async () => {
    if (!authState.authenticated) return;
    setLoadingData(true);
    try {
      const params = new URLSearchParams();
      if (searchQuery.trim()) params.set('q', searchQuery.trim());
      if (filterPub) params.set('publicationStatus', filterPub);
      if (filterReview) params.set('reviewStatus', filterReview);
      if (filterOcr) params.set('ocrStatus', filterOcr);
      if (filterType) params.set('documentType', filterType);
      if (filterCollection) params.set('collectionId', filterCollection);
      if (duplicatesOnly) params.set('duplicatesOnly', 'true');

      const [ovRes, colRes, docRes, jobsRes] = await Promise.all([
        fetch('/api/admin/archive/overview'),
        fetch('/api/admin/archive/collections'),
        fetch(`/api/admin/archive/documents?${params.toString()}`),
        fetch('/api/admin/archive/jobs'),
      ]);

      if (ovRes.status === 401) {
        setAuthState((prev) => ({ ...prev, authenticated: false, user: null }));
        return;
      }

      const [ovData, colData, docData, jobsData] = await Promise.all([
        ovRes.json(),
        colRes.json(),
        docRes.json(),
        jobsRes.json(),
      ]);

      setOverview(ovData);
      setCollections(colData.collections || []);
      setDocuments(docData.documents || []);
      setJobs(jobsData.jobs || []);
    } finally {
      setLoadingData(false);
    }
  }, [
    authState.authenticated,
    searchQuery,
    filterPub,
    filterReview,
    filterOcr,
    filterType,
    filterCollection,
    duplicatesOnly,
  ]);

  useEffect(() => {
    refreshAll();
  }, [refreshAll, activeTab]);

  const handleLogout = async () => {
    await fetch('/api/admin/archive/auth', { method: 'DELETE' });
    setAuthState((prev) => ({ ...prev, authenticated: false, user: null }));
  };

  const toggleSelect = (id) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const toggleSelectAll = () => {
    if (selectedIds.length === documents.length) {
      setSelectedIds([]);
    } else {
      setSelectedIds(documents.map((d) => d.id));
    }
  };

  const runBulkAction = async (action, overrideIds = null) => {
    const targetIds = overrideIds || selectedIds;
    if (targetIds.length === 0) return;
    setBulkBusy(true);
    setStatusMessage('');
    try {
      const res = await fetch('/api/admin/archive/documents/bulk', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          documentIds: targetIds,
          action,
          collectionId: action === 'assign_collection' ? bulkCollectionId : undefined,
        }),
      });
      const data = await res.json();
      if (res.ok) {
        const results = data.results || [];
        const okCount = results.filter((r) => r.ok).length;
        const storageFilesDeleted = results.reduce((sum, r) => sum + (Number(r.storageDeleted) || 0), 0);
        const firstErr = results.find((r) => !r.ok)?.error;
        setStatusMessage(
          `Action "${action.replace(/_/g, ' ')}" completed for ${okCount}/${targetIds.length} document(s)${
            storageFilesDeleted > 0 ? ` (${storageFilesDeleted} storage file(s) purged)` : ''
          }.${firstErr ? ` First error: ${firstErr}` : ''}`
        );
        setSelectedIds([]);
        await refreshAll();
      } else {
        setStatusMessage(data.error || 'Bulk action failed.');
      }
    } finally {
      setBulkBusy(false);
    }
  };

  const stuckDocs = documents.filter(
    (d) => !d.is_duplicate && (d.ocr_status === 'pending' || d.ocr_status === 'failed')
  );
  const duplicateDocsList = documents.filter((d) => Boolean(d.is_duplicate));

  const handleJobAction = async (jobId, action) => {
    setStatusMessage('');
    const res = await fetch(`/api/admin/archive/jobs/${encodeURIComponent(jobId)}/${action}`, {
      method: 'POST',
    });
    const data = await res.json();
    if (res.ok) {
      setStatusMessage(`Job ${action} succeeded.`);
      await refreshAll();
    } else {
      setStatusMessage(data.error || `Job ${action} failed.`);
    }
  };

  const applyQuickFilter = (quick) => {
    setFilterPub(quick.publicationStatus || '');
    setFilterReview(quick.reviewStatus || '');
    setFilterOcr(quick.ocrStatus || '');
    setDuplicatesOnly(Boolean(quick.duplicatesOnly));
    setActiveTab('documents');
  };

  const clearFilters = () => {
    setSearchQuery('');
    setFilterPub('');
    setFilterReview('');
    setFilterOcr('');
    setFilterType('');
    setFilterCollection('');
    setDuplicatesOnly(false);
  };

  return (
    <>
      <Head>
        <title>Archive Administration | Ask Fred — Confidence of The Mob</title>
        <meta name="robots" content="noindex, nofollow" />
      </Head>

      {authState.loading ? (
        <main className="max-w-6xl mx-auto px-4 py-24 text-center font-type text-sm text-text-dim">
          Checking archive clearance…
        </main>
      ) : !authState.authenticated ? (
        <AdminLoginGate
          authMeta={authState.meta}
          onAuthenticated={(user) =>
            setAuthState((prev) => ({ ...prev, authenticated: true, user }))
          }
        />
      ) : (
        <main className="max-w-[1280px] mx-auto px-4 sm:px-6 py-10 space-y-8">
          {/* Header Bar */}
          <div className="flex flex-wrap items-start justify-between gap-4 border-b border-rule pb-6">
            <div>
              <span className="stamp text-[0.72rem] mb-2">Private Archive Management</span>
              <h1 className="font-display font-black text-3xl sm:text-4xl text-text mt-1">
                Ask Fred Archive Dashboard
              </h1>
              <p className="text-sm text-text-dim mt-1">
                Signed in as <strong className="text-paper">{authState.user?.email}</strong> · Every uploaded document remains private until you approve &amp; publish.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <a
                href="/api/admin/archive/export"
                className="btn btn-ghost py-2 px-4 text-xs"
              >
                Export Full Archive (.zip)
              </a>
              <button
                type="button"
                onClick={refreshAll}
                className="px-3.5 py-2 text-xs font-type uppercase border border-rule rounded text-paper-dim hover:text-text cursor-pointer"
              >
                {loadingData ? 'Refreshing…' : 'Refresh'}
              </button>
              <button
                type="button"
                onClick={handleLogout}
                className="px-3.5 py-2 text-xs font-type uppercase border border-rule rounded text-text-dim hover:text-stamp cursor-pointer"
              >
                Sign Out
              </button>
            </div>
          </div>

          {/* KPI Overview */}
          <ArchiveOverviewStats overview={overview} onSelectQuickFilter={applyQuickFilter} />

          {/* Status Feedback */}
          {statusMessage && (
            <div role="status" className="bg-ink-2 border border-paper-dim/50 rounded px-4 py-2.5 text-xs font-type text-paper">
              {statusMessage}
            </div>
          )}

          {/* Primary Navigation Tabs */}
          <div className="flex flex-wrap items-center gap-2 border-b border-rule pb-3" role="tablist">
            {[
              { id: 'documents', label: `Archive Documents (${documents.length})` },
              { id: 'upload', label: 'Upload Documents' },
              { id: 'jobs', label: `Processing Queue (${jobs.length})` },
              { id: 'index', label: 'AI Search Index & Cost' },
              { id: 'presets', label: 'Preset Questions' },
              { id: 'logs', label: 'Questions & Logs' },
            ].map((tab) => (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={activeTab === tab.id}
                onClick={() => setActiveTab(tab.id)}
                className={`px-4 py-2 rounded-[4px] font-type text-xs uppercase tracking-[0.12em] border transition cursor-pointer ${
                  activeTab === tab.id
                    ? 'bg-stamp border-stamp text-white'
                    : 'bg-ink-2 border-rule text-text-dim hover:text-text hover:border-paper-dim'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {/* TAB 1: UPLOAD */}
          {activeTab === 'upload' && (
            <ArchiveUploadPanel
              collections={collections}
              resolvedDocumentIds={resolvedUploadDocIds}
              onCollectionCreated={(col) => setCollections((prev) => [...prev, col])}
              onUploadFinished={refreshAll}
              onOpenReview={(docId) => setReviewDocumentId(docId)}
            />
          )}

          {/* TAB 4: AI SEARCH INDEX & RETRIEVAL LAB */}
          {activeTab === 'index' && <ArchiveIndexPanel onIndexChanged={refreshAll} />}

          {/* TAB 5: PRE-APPROVED PRESET QUESTIONS */}
          {activeTab === 'presets' && <ArchivePresetsPanel />}

          {/* TAB 6: VISITOR QUESTIONS & AI OUTPUT LOGS */}
          {activeTab === 'logs' && <ArchiveConversationsPanel />}

          {/* TAB 2: DOCUMENTS TABLE */}
          {activeTab === 'documents' && (
            <section aria-label="Archive documents list" className="space-y-4">
              {/* Filter Controls */}
              <div className="bg-ink-2 border border-rule rounded-[6px] p-4 flex flex-wrap items-center gap-3">
                <input
                  type="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search titles, filenames, dates…"
                  aria-label="Search archive documents"
                  className="flex-1 min-w-[200px] bg-ink border border-rule rounded px-3 py-2 text-sm text-text"
                />
                <select
                  value={filterPub}
                  onChange={(e) => setFilterPub(e.target.value)}
                  aria-label="Filter by publication status"
                  className="bg-ink border border-rule rounded px-3 py-2 text-xs text-text"
                >
                  <option value="">All Visibility</option>
                  <option value="private">Private</option>
                  <option value="published">Published</option>
                  <option value="unpublished">Unpublished</option>
                </select>
                <select
                  value={filterReview}
                  onChange={(e) => setFilterReview(e.target.value)}
                  aria-label="Filter by review status"
                  className="bg-ink border border-rule rounded px-3 py-2 text-xs text-text"
                >
                  <option value="">All Review States</option>
                  <option value="needs_attention">Needs Attention</option>
                  <option value="pending_review">Pending Review</option>
                  <option value="approved">Approved</option>
                  <option value="rejected">Rejected</option>
                </select>
                <select
                  value={filterType}
                  onChange={(e) => setFilterType(e.target.value)}
                  aria-label="Filter by document category"
                  className="bg-ink border border-rule rounded px-3 py-2 text-xs text-text"
                >
                  <option value="">All Categories</option>
                  {DOCUMENT_TYPES.map((t) => (
                    <option key={t.value} value={t.value}>{t.label}</option>
                  ))}
                </select>
                <select
                  value={filterCollection}
                  onChange={(e) => setFilterCollection(e.target.value)}
                  aria-label="Filter by collection"
                  className="bg-ink border border-rule rounded px-3 py-2 text-xs text-text"
                >
                  <option value="">All Collections</option>
                  {collections.map((c) => (
                    <option key={c.id} value={c.id}>{c.name}</option>
                  ))}
                </select>
                <label className="inline-flex items-center gap-1.5 text-xs text-text-dim cursor-pointer">
                  <input
                    type="checkbox"
                    checked={duplicatesOnly}
                    onChange={(e) => setDuplicatesOnly(e.target.checked)}
                    className="accent-stamp"
                  />
                  Duplicates only
                </label>
                <button
                  type="button"
                  onClick={clearFilters}
                  className="text-xs font-type uppercase text-paper-dim hover:text-text underline cursor-pointer"
                >
                  Reset
                </button>
              </div>

              {/* Quick Maintenance Banner for Stuck or Duplicate Docs */}
              {(stuckDocs.length > 0 || duplicateDocsList.length > 0) && (
                <div className="bg-amber-950/30 border border-amber-700/60 rounded-[6px] px-4 py-3 flex flex-wrap items-center justify-between gap-3">
                  <span className="font-type text-xs text-amber-200">
                    {stuckDocs.length > 0 ? `${stuckDocs.length} pending/failed doc(s) awaiting OCR` : ''}
                    {stuckDocs.length > 0 && duplicateDocsList.length > 0 ? ' · ' : ''}
                    {duplicateDocsList.length > 0 ? `${duplicateDocsList.length} duplicate row(s)` : ''}
                  </span>
                  <div className="flex flex-wrap items-center gap-2">
                    {stuckDocs.length > 0 && (
                      <button
                        type="button"
                        disabled={bulkBusy}
                        onClick={() => runBulkAction('reprocess', stuckDocs.map((d) => d.id))}
                        className="px-3 py-1.5 text-xs font-type uppercase bg-stamp text-white rounded hover:bg-stamp-hover cursor-pointer disabled:opacity-40"
                      >
                        {bulkBusy ? 'Processing…' : `Reprocess Stuck (${stuckDocs.length})`}
                      </button>
                    )}
                    {duplicateDocsList.length > 0 && (
                      <button
                        type="button"
                        disabled={bulkBusy}
                        onClick={() => runBulkAction('delete_duplicates', duplicateDocsList.map((d) => d.id))}
                        className="px-3 py-1.5 text-xs font-type uppercase border border-amber-600/80 text-amber-200 rounded hover:bg-amber-900/40 cursor-pointer disabled:opacity-40"
                      >
                        {bulkBusy ? 'Cleaning…' : `Delete Duplicates (${duplicateDocsList.length})`}
                      </button>
                    )}
                  </div>
                </div>
              )}

              {/* Bulk Actions Bar */}
              {selectedIds.length > 0 && (
                <div className="bg-paper/10 border border-paper-dim/50 rounded-[6px] px-4 py-3 flex flex-wrap items-center justify-between gap-3">
                  <span className="font-type text-xs text-paper uppercase">
                    {selectedIds.length} document(s) selected
                  </span>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={bulkBusy}
                      onClick={() => runBulkAction('reprocess')}
                      className="px-3 py-1.5 text-xs font-type uppercase border border-paper-dim text-paper rounded hover:bg-paper/15 cursor-pointer disabled:opacity-40"
                    >
                      Reprocess Selected
                    </button>
                    <button
                      type="button"
                      disabled={bulkBusy}
                      onClick={() => {
                        if (window.confirm(`Permanently delete ${selectedIds.length} unpublished document(s) and ALL their stored files (original scans + OCR files) from cloud storage? This cannot be undone.`)) {
                          runBulkAction('delete_unpublished');
                        }
                      }}
                      className="px-3 py-1.5 text-xs font-type uppercase border border-stamp/70 text-stamp rounded hover:bg-stamp/15 cursor-pointer disabled:opacity-40"
                    >
                      Delete Selected &amp; Storage Files
                    </button>
                    <button
                      type="button"
                      disabled={bulkBusy}
                      onClick={() => runBulkAction('approve_publish')}
                      className="px-3 py-1.5 text-xs font-type uppercase bg-stamp text-white rounded hover:bg-stamp-hover cursor-pointer disabled:opacity-40"
                    >
                      Bulk Approve &amp; Publish
                    </button>
                    <button
                      type="button"
                      disabled={bulkBusy}
                      onClick={() => runBulkAction('set_private')}
                      className="px-3 py-1.5 text-xs font-type uppercase border border-rule rounded text-paper hover:border-paper-dim cursor-pointer disabled:opacity-40"
                    >
                      Set Private
                    </button>
                    <select
                      value={bulkCollectionId}
                      onChange={(e) => setBulkCollectionId(e.target.value)}
                      aria-label="Target collection for bulk assignment"
                      className="bg-ink border border-rule rounded px-2.5 py-1.5 text-xs text-text"
                    >
                      <option value="">Assign collection…</option>
                      {collections.map((c) => (
                        <option key={c.id} value={c.id}>{c.name}</option>
                      ))}
                    </select>
                    <button
                      type="button"
                      disabled={bulkBusy || !bulkCollectionId}
                      onClick={() => runBulkAction('assign_collection')}
                      className="px-3 py-1.5 text-xs font-type uppercase border border-rule rounded text-paper hover:border-paper-dim cursor-pointer disabled:opacity-40"
                    >
                      Apply
                    </button>
                  </div>
                </div>
              )}

              {/* Responsive Documents Table */}
              <div className="bg-ink-2 border border-rule rounded-[6px] overflow-x-auto">
                <table className="w-full text-left border-collapse text-sm">
                  <thead>
                    <tr className="border-b border-rule font-type text-[0.68rem] uppercase tracking-[0.14em] text-text-dim">
                      <th className="p-3.5 w-10">
                        <input
                          type="checkbox"
                          aria-label="Select all documents"
                          checked={documents.length > 0 && selectedIds.length === documents.length}
                          onChange={toggleSelectAll}
                          className="accent-stamp"
                        />
                      </th>
                      <th className="p-3.5">Document</th>
                      <th className="p-3.5">Type &amp; Date</th>
                      <th className="p-3.5">Pages / OCR</th>
                      <th className="p-3.5">Review</th>
                      <th className="p-3.5">Visibility</th>
                      <th className="p-3.5 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-rule/60">
                    {documents.length === 0 ? (
                      <tr>
                        <td colSpan={7} className="p-8 text-center text-text-dim">
                          No documents match your current filters.
                        </td>
                      </tr>
                    ) : (
                      documents.map((doc) => (
                        <tr key={doc.id} className="hover:bg-ink/50 transition-colors">
                          <td className="p-3.5 align-top">
                            <input
                              type="checkbox"
                              aria-label={`Select ${doc.display_title}`}
                              checked={selectedIds.includes(doc.id)}
                              onChange={() => toggleSelect(doc.id)}
                              className="accent-stamp mt-1"
                            />
                          </td>
                          <td className="p-3.5 align-top max-w-md">
                            <div className="font-display font-bold text-text leading-snug">
                              {doc.display_title}
                            </div>
                            <div className="font-type text-[0.68rem] text-text-dim mt-0.5 truncate">
                              {doc.original_filename}
                            </div>
                            <div className="flex flex-wrap gap-1.5 mt-1.5">
                              {doc.is_synthetic && <StatusBadge label="Synthetic" tone="paper" />}
                              {doc.is_duplicate && <StatusBadge label="Duplicate" tone="warn" />}
                              {doc.redaction_applied && <StatusBadge label="Redacted" tone="paper" />}
                            </div>
                          </td>
                          <td className="p-3.5 align-top text-xs">
                            <div className="text-paper">{String(doc.document_type || '').replace(/_/g, ' ')}</div>
                            <div className="font-type text-[0.68rem] text-text-dim mt-0.5">
                              {doc.document_date_raw || 'Date unknown'}
                            </div>
                          </td>
                          <td className="p-3.5 align-top text-xs space-y-1">
                            <div>
                              <StatusBadge
                                label={doc.ocr_status}
                                tone={
                                  doc.ocr_status === 'failed'
                                    ? 'danger'
                                    : doc.ocr_status === 'completed' || doc.ocr_status === 'native_extracted'
                                    ? 'success'
                                    : 'warn'
                                }
                              />
                            </div>
                            <div className="font-type text-[0.68rem] text-text-dim">
                              {doc.page_count} pg · {doc.ocr_confidence_avg ? `${Math.round(doc.ocr_confidence_avg * 100)}% conf` : '—'}
                            </div>
                          </td>
                          <td className="p-3.5 align-top">
                            <StatusBadge
                              label={doc.review_status}
                              tone={
                                doc.review_status === 'approved'
                                  ? 'success'
                                  : doc.review_status === 'needs_attention'
                                  ? 'warn'
                                  : doc.review_status === 'rejected'
                                  ? 'danger'
                                  : 'neutral'
                              }
                            />
                          </td>
                          <td className="p-3.5 align-top">
                            <StatusBadge
                              label={doc.publication_status}
                              tone={doc.publication_status === 'published' ? 'success' : 'neutral'}
                            />
                          </td>
                          <td className="p-3.5 align-top text-right">
                            <button
                              type="button"
                              onClick={() => setReviewDocumentId(doc.id)}
                              className="px-3 py-1.5 text-xs font-type uppercase bg-ink border border-rule hover:border-stamp text-paper rounded cursor-pointer"
                            >
                              Review →
                            </button>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          {/* TAB 3: PROCESSING QUEUE */}
          {activeTab === 'jobs' && (
            <section aria-label="Background processing jobs" className="bg-ink-2 border border-rule rounded-[6px] overflow-x-auto">
              <table className="w-full text-left border-collapse text-sm">
                <thead>
                  <tr className="border-b border-rule font-type text-[0.68rem] uppercase tracking-[0.14em] text-text-dim">
                    <th className="p-3.5">Job Type &amp; Stage</th>
                    <th className="p-3.5">Status</th>
                    <th className="p-3.5">Attempts</th>
                    <th className="p-3.5">Est. Cost</th>
                    <th className="p-3.5">Details / Error</th>
                    <th className="p-3.5 text-right">Controls</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-rule/60 text-xs">
                  {jobs.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="p-8 text-center text-text-dim">
                        No background jobs found.
                      </td>
                    </tr>
                  ) : (
                    jobs.map((job) => (
                      <tr key={job.id} className="hover:bg-ink/40">
                        <td className="p-3.5">
                          <div className="font-display font-bold text-text">{job.job_type}</div>
                          <div className="font-type text-[0.68rem] text-text-dim">
                            Stage: {job.current_stage} · Doc {String(job.document_id).slice(0, 8)}…
                          </div>
                        </td>
                        <td className="p-3.5">
                          <StatusBadge
                            label={job.status}
                            tone={
                              job.status === 'succeeded'
                                ? 'success'
                                : job.status === 'failed'
                                ? 'danger'
                                : job.status === 'cancelled'
                                ? 'neutral'
                                : 'warn'
                            }
                          />
                        </td>
                        <td className="p-3.5 font-type text-text-dim">
                          {job.attempt_count} / {job.max_attempts}
                        </td>
                        <td className="p-3.5 font-type text-paper">
                          ${Number(job.cost_estimate_usd || 0).toFixed(4)}
                        </td>
                        <td className="p-3.5 max-w-md">
                          {job.last_error ? (
                            <span className="text-stamp">{job.last_error}</span>
                          ) : (
                            <span className="text-text-dim">
                              {job.completed_at ? `Completed ${new Date(job.completed_at).toLocaleString()}` : 'Waiting'}
                            </span>
                          )}
                        </td>
                        <td className="p-3.5 text-right space-x-2 whitespace-nowrap">
                          {(job.status === 'failed' || job.status === 'cancelled') && (
                            <button
                              type="button"
                              onClick={() => handleJobAction(job.id, 'retry')}
                              className="px-2.5 py-1 font-type uppercase bg-stamp text-white rounded hover:bg-stamp-hover cursor-pointer"
                            >
                              Retry
                            </button>
                          )}
                          {(job.status === 'queued' || job.status === 'running') && (
                            <button
                              type="button"
                              onClick={() => handleJobAction(job.id, 'cancel')}
                              className="px-2.5 py-1 font-type uppercase border border-rule text-text-dim hover:text-text rounded cursor-pointer"
                            >
                              Cancel
                            </button>
                          )}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </section>
          )}

          {/* Side-by-Side Review Modal */}
          {reviewDocumentId && (
            <DocumentReviewModal
              documentId={reviewDocumentId}
              collections={collections}
              onCollectionCreated={(col) =>
                setCollections((prev) => (prev.some((c) => c.id === col.id) ? prev : [...prev, col]))
              }
              onClose={() => setReviewDocumentId(null)}
              onSaved={(info) => {
                if (
                  info?.documentId &&
                  ['approve_publish', 'approve_private', 'reject'].includes(info.action)
                ) {
                  setResolvedUploadDocIds((prev) =>
                    prev.includes(info.documentId) ? prev : [...prev, info.documentId]
                  );
                }
                refreshAll();
              }}
            />
          )}
        </main>
      )}
    </>
  );
}
