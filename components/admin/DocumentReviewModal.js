import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ACCESS_LEVELS,
  DATE_PRECISIONS,
  DOCUMENT_TYPES,
  SOURCE_CLASSIFICATIONS,
} from '../../lib/ask-fred/constants';
import {
  formatHistoricalDateForPrecision,
  getHistoricalDateFieldMeta,
} from '../../lib/ask-fred/date-format';

export default function DocumentReviewModal({ documentId, collections, onCollectionCreated, onClose, onSaved }) {
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const [detail, setDetail] = useState(null);
  const [activePageIndex, setActivePageIndex] = useState(0);
  const [leftTab, setLeftTab] = useState('scan'); // 'scan' | 'raw_ocr'
  const [zoom, setZoom] = useState(1);

  // Editable state
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [documentType, setDocumentType] = useState('other');
  const [sourceClassification, setSourceClassification] = useState('original_archive_document');
  const [collectionId, setCollectionId] = useState('');
  const [dateRaw, setDateRaw] = useState('');
  const [datePrecision, setDatePrecision] = useState('unknown');
  const [accessLevel, setAccessLevel] = useState('private');
  const [peopleText, setPeopleText] = useState('');
  const [orgsText, setOrgsText] = useState('');
  const [locationsText, setLocationsText] = useState('');
  const [keywordsText, setKeywordsText] = useState('');

  const [pagesState, setPagesState] = useState([]);
  const [redactionTerm, setRedactionTerm] = useState('');
  const [redactionReason, setRedactionReason] = useState('');
  const [pendingRedactions, setPendingRedactions] = useState([]);
  const [showNewCollection, setShowNewCollection] = useState(false);
  const [newCollectionName, setNewCollectionName] = useState('');
  const [creatingCollection, setCreatingCollection] = useState(false);
  const [dateHint, setDateHint] = useState('');
  const savedSnapshotRef = useRef('');
  const knownDatesRef = useRef({ exact: null, month: null, year: null });

  const rememberDateParts = (val) => {
    const s = String(val || '').trim();
    const exactMatch = s.match(/\b(18\d{2}|19\d{2}|20\d{2})-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])\b/);
    if (exactMatch) {
      knownDatesRef.current.exact = exactMatch[0];
      knownDatesRef.current.month = exactMatch[0].slice(0, 7);
      knownDatesRef.current.year = exactMatch[0].slice(0, 4);
      return;
    }
    const monthMatch = s.match(/\b(18\d{2}|19\d{2}|20\d{2})-(0[1-9]|1[0-2])\b/);
    if (monthMatch) {
      knownDatesRef.current.month = monthMatch[0];
      knownDatesRef.current.year = monthMatch[0].slice(0, 4);
      return;
    }
    const yearMatch = s.match(/\b(18\d{2}|19\d{2}|20\d{2})\b/);
    if (yearMatch) {
      knownDatesRef.current.year = yearMatch[1];
    }
  };

  const handleDateRawChange = (val) => {
    setDateRaw(val);
    setDateHint('');
    rememberDateParts(val);
  };

  const handleDatePrecisionChange = (nextPrecision) => {
    setDatePrecision(nextPrecision);
    const sampleText = pagesState
      .slice(0, 10)
      .map((p) => p.approved_transcription || p.raw_ocr_text || '')
      .join('\n');

    const formatted = formatHistoricalDateForPrecision({
      precision: nextPrecision,
      currentValue: dateRaw,
      docDateStart: detail?.document?.document_date_start || null,
      docDateEnd: detail?.document?.document_date_end || null,
      bestKnownExact: knownDatesRef.current.exact,
      bestKnownMonth: knownDatesRef.current.month,
      bestKnownYear: knownDatesRef.current.year,
      text: sampleText,
      filename: detail?.document?.original_filename || '',
    });

    setDateRaw(formatted.value);
    rememberDateParts(formatted.value);

    if (formatted.source === 'document') {
      setDateHint(`Auto-filled "${formatted.value}" from document text.`);
    } else if (
      nextPrecision === 'exact' &&
      formatted.source === 'unchanged' &&
      !/^\d{4}-\d{2}-\d{2}$/.test(formatted.value)
    ) {
      setDateHint('No exact day found in text — enter YYYY-MM-DD manually.');
    } else {
      setDateHint('');
    }
  };

  const buildFormSnapshot = (vals) => JSON.stringify(vals);

  const handleCreateCollection = async () => {
    const clean = newCollectionName.trim();
    if (!clean) return;
    setCreatingCollection(true);
    setError('');
    try {
      const res = await fetch('/api/admin/archive/collections', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: clean, is_public: true }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to create collection.');
      if (data.collection) {
        onCollectionCreated?.(data.collection);
        setCollectionId(data.collection.id);
        setNewCollectionName('');
        setShowNewCollection(false);
        setNotice(`Created collection "${data.collection.name}" and selected it.`);
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setCreatingCollection(false);
    }
  };

  const loadDetail = async () => {
    setLoading(true);
    setError('');
    try {
      const res = await fetch(`/api/admin/archive/documents/${encodeURIComponent(documentId)}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to load document.');

      setDetail(data);
      const doc = data.document;
      setTitle(doc.display_title || '');
      setDescription(doc.description || '');
      setDocumentType(doc.document_type || 'other');
      setSourceClassification(doc.source_classification || 'original_archive_document');
      setCollectionId(doc.collection_id || '');
      setDateRaw(doc.document_date_raw || '');
      setDatePrecision(
        doc.date_precision && doc.date_precision !== 'unknown' ? doc.date_precision : 'exact'
      );
      setDateHint('');
      knownDatesRef.current = { exact: null, month: null, year: null };
      rememberDateParts(doc.document_date_raw || '');
      if (
        doc.document_date_start &&
        !(doc.document_date_start.endsWith('-01-01') && doc.document_date_end?.endsWith('-12-31'))
      ) {
        rememberDateParts(doc.document_date_start);
      }
      setAccessLevel(doc.access_level || 'private');

      const meta = Object.keys(doc.approved_metadata || {}).length
        ? doc.approved_metadata
        : { ...(doc.inferred_metadata || {}), ...(doc.extracted_metadata || {}) };

      setPeopleText((meta.people || []).join(', '));
      setOrgsText((meta.organizations || []).join(', '));
      setLocationsText((meta.locations || []).join(', '));
      setKeywordsText((meta.keywords || []).join(', '));

      const loadedPages = data.pages || [];
      const anyPageAlreadyPublished = loadedPages.some((p) => Boolean(p.is_published));
      const nextPages = loadedPages.map((p) => ({
        ...p,
        approved_transcription: p.approved_transcription ?? p.raw_ocr_text ?? '',
        // Default all pages to selected for publishing when reviewing a fresh unpublished doc
        // (nothing is published until the admin explicitly clicks "Approve & Publish")
        is_published: anyPageAlreadyPublished ? Boolean(p.is_published) : true,
      }));
      setPagesState(nextPages);
      setPendingRedactions([]);

      const nextTitle = doc.display_title || '';
      const nextDesc = doc.description || '';
      const nextType = doc.document_type || 'other';
      const nextSource = doc.source_classification || 'original_archive_document';
      const nextCol = doc.collection_id || '';
      const nextDate = doc.document_date_raw || '';
      const nextPrecision =
        doc.date_precision && doc.date_precision !== 'unknown' ? doc.date_precision : 'exact';
      const nextAccess = doc.access_level || 'private';
      const nextPeople = (meta.people || []).join(', ');
      const nextOrgs = (meta.organizations || []).join(', ');
      const nextLocs = (meta.locations || []).join(', ');
      const nextKeys = (meta.keywords || []).join(', ');

      savedSnapshotRef.current = buildFormSnapshot({
        title: nextTitle,
        description: nextDesc,
        documentType: nextType,
        sourceClassification: nextSource,
        collectionId: nextCol,
        dateRaw: nextDate,
        datePrecision: nextPrecision,
        accessLevel: nextAccess,
        peopleText: nextPeople,
        orgsText: nextOrgs,
        locationsText: nextLocs,
        keywordsText: nextKeys,
        pages: nextPages.map((p) => ({
          id: p.id,
          t: p.approved_transcription,
          pub: p.is_published,
        })),
      });
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (documentId) {
      setActivePageIndex(0);
      loadDetail();
    }
  }, [documentId]);

  useEffect(() => {
    const onKeyDown = (e) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const activePage = pagesState[activePageIndex] || null;

  const isAlreadyPublished = detail?.document?.publication_status === 'published';

  const hasUnsavedChanges = useMemo(() => {
    if (pendingRedactions.length > 0) return true;
    if (!savedSnapshotRef.current) return false;
    const current = buildFormSnapshot({
      title,
      description,
      documentType,
      sourceClassification,
      collectionId,
      dateRaw,
      datePrecision,
      accessLevel,
      peopleText,
      orgsText,
      locationsText,
      keywordsText,
      pages: pagesState.map((p) => ({
        id: p.id,
        t: p.approved_transcription,
        pub: p.is_published,
      })),
    });
    return current !== savedSnapshotRef.current;
  }, [
    title,
    description,
    documentType,
    sourceClassification,
    collectionId,
    dateRaw,
    datePrecision,
    accessLevel,
    peopleText,
    orgsText,
    locationsText,
    keywordsText,
    pagesState,
    pendingRedactions,
  ]);

  const updateActivePage = (patch) => {
    setPagesState((prev) =>
      prev.map((p, idx) => (idx === activePageIndex ? { ...p, ...patch } : p))
    );
  };

  const addRedactionRule = (term, reason = 'Sensitive information redacted') => {
    const clean = String(term || '').trim();
    if (!clean) return;
    setPendingRedactions((prev) => [
      ...prev,
      { term: clean, reason: reason || 'Sensitive information redacted' },
    ]);
    setRedactionTerm('');
    setRedactionReason('');
  };

  const submitReview = async (action) => {
    setSaving(true);
    setError('');
    setNotice('');
    try {
      const splitCsv = (str) =>
        str
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean);

      const res = await fetch(`/api/admin/archive/documents/${encodeURIComponent(documentId)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action,
          metadataPatch: {
            display_title: title,
            description,
            document_type: documentType,
            source_classification: sourceClassification,
            collection_id: collectionId || null,
            document_date_raw: dateRaw || null,
            date_precision: datePrecision,
            access_level: accessLevel,
            approved_metadata: {
              people: splitCsv(peopleText),
              organizations: splitCsv(orgsText),
              locations: splitCsv(locationsText),
              keywords: splitCsv(keywordsText),
            },
          },
          pageUpdates: pagesState.map((p) => ({
            id: p.id,
            page_number: p.page_number,
            approved_transcription: p.approved_transcription,
            is_published: p.is_published,
          })),
          redactionRules: pendingRedactions,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to save review.');

      const syncNote =
        action === 'approve_publish' && data.indexSyncResult
          ? data.indexSyncResult.ok
            ? ' · Indexed into Ask Fred File Search!'
            : ` · Published, but AI index sync reported: ${data.indexSyncResult.error}`
          : '';
      setNotice(
        `Saved (${action.replace(/_/g, ' ')}) — Version ${data.document?.version_number || ''}${syncNote}`
      );
      await loadDetail();
      onSaved?.({ action, documentId });
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  };

  const handleReprocess = async () => {
    setSaving(true);
    setError('');
    setNotice('');
    try {
      const res = await fetch(`/api/admin/archive/documents/${encodeURIComponent(documentId)}/reprocess`, {
        method: 'POST',
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Reprocessing failed.');
      setNotice('Document reprocessed successfully.');
      await loadDetail();
      onSaved?.();
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Document review and approval workspace"
      className="fixed inset-0 z-[90] bg-black/80 backdrop-blur-sm flex items-center justify-center p-2 sm:p-4"
    >
      <div className="bg-ink border border-rule rounded-[8px] w-full max-w-[1440px] h-[94vh] flex flex-col overflow-hidden shadow-2xl">
        {/* Top Bar */}
        <div className="bg-ink-2 px-5 py-3.5 border-b border-rule flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="font-type text-[0.65rem] uppercase tracking-[0.16em] text-stamp">
                Side-by-Side Archival Review
              </span>
              {detail?.document?.is_synthetic && (
                <span className="px-2 py-0.5 rounded bg-paper/15 text-paper font-type text-[0.62rem] uppercase">
                  Synthetic Fixture
                </span>
              )}
              {detail?.document && (
                <span className="font-type text-[0.65rem] text-text-dim uppercase">
                  Status: {detail.document.publication_status} · {detail.document.review_status} · v{detail.document.version_number}
                </span>
              )}
            </div>
            <h2 className="font-display font-bold text-lg text-text truncate">
              {title || detail?.document?.original_filename || 'Loading document…'}
            </h2>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={saving || loading}
              onClick={handleReprocess}
              className="px-3 py-1.5 text-xs font-type uppercase border border-rule rounded text-paper-dim hover:text-text hover:border-paper-dim cursor-pointer disabled:opacity-40"
            >
              Reprocess OCR/AI
            </button>
            <button
              type="button"
              onClick={onClose}
              className="px-3 py-1.5 text-xs font-type uppercase border border-rule rounded text-text-dim hover:text-text cursor-pointer"
            >
              Close (Esc)
            </button>
          </div>
        </div>

        {/* Error / Success Banners */}
        {(error || notice) && (
          <div className="px-5 py-2 border-b border-rule bg-ink-2">
            {error && <p role="alert" className="text-xs text-stamp font-bold">{error}</p>}
            {notice && <p role="status" className="text-xs text-emerald-300 font-type">{notice}</p>}
          </div>
        )}

        {/* Body */}
        {loading ? (
          <div className="flex-1 flex items-center justify-center font-type text-sm text-text-dim">
            Loading original scan, OCR, and metadata…
          </div>
        ) : (
          <div className="flex-1 grid grid-cols-1 lg:grid-cols-2 overflow-hidden">
            {/* LEFT: Original Scan & Raw OCR */}
            <div className="border-b lg:border-b-0 lg:border-r border-rule flex flex-col overflow-hidden bg-[#110e0c]">
              <div className="px-4 py-2.5 bg-ink-2 border-b border-rule flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setLeftTab('scan')}
                    className={`px-2.5 py-1 rounded text-xs font-type uppercase cursor-pointer ${
                      leftTab === 'scan' ? 'bg-stamp text-white' : 'text-text-dim hover:text-text'
                    }`}
                  >
                    Original Scan
                  </button>
                  <button
                    type="button"
                    onClick={() => setLeftTab('raw_ocr')}
                    className={`px-2.5 py-1 rounded text-xs font-type uppercase cursor-pointer ${
                      leftTab === 'raw_ocr' ? 'bg-stamp text-white' : 'text-text-dim hover:text-text'
                    }`}
                  >
                    Immutable Raw OCR
                  </button>
                  {detail?.originalPreviewUrl && (
                    <a
                      href={detail.originalPreviewUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="ml-2 text-xs font-type text-paper-dim hover:text-paper underline"
                    >
                      Open Original ↗
                    </a>
                  )}
                </div>

                {leftTab === 'scan' && (
                  <div className="flex items-center gap-1.5 text-xs font-type">
                    <button
                      type="button"
                      onClick={() => setZoom((z) => Math.max(0.6, Number((z - 0.2).toFixed(1))))}
                      className="px-2 py-0.5 border border-rule rounded text-text-dim hover:text-text cursor-pointer"
                    >
                      −
                    </button>
                    <span className="text-text-dim w-10 text-center">{Math.round(zoom * 100)}%</span>
                    <button
                      type="button"
                      onClick={() => setZoom((z) => Math.min(2.2, Number((z + 0.2).toFixed(1))))}
                      className="px-2 py-0.5 border border-rule rounded text-text-dim hover:text-text cursor-pointer"
                    >
                      +
                    </button>
                  </div>
                )}
              </div>

              {/* Page Switcher */}
              {pagesState.length > 0 && (
                <div className="px-4 py-2 border-b border-rule/70 bg-ink flex items-center gap-2 overflow-x-auto">
                  <span className="font-type text-[0.65rem] uppercase text-text-dim shrink-0">Pages:</span>
                  {pagesState.map((p, idx) => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => setActivePageIndex(idx)}
                      className={`px-2.5 py-1 rounded text-xs font-type shrink-0 border cursor-pointer ${
                        idx === activePageIndex
                          ? 'bg-paper text-ink border-paper font-bold'
                          : 'bg-ink-2 text-text-dim border-rule hover:text-text'
                      }`}
                    >
                      P.{p.page_number}
                      {p.vision_discrepancies?.length > 0 ? ' ⚠' : ''}
                    </button>
                  ))}
                </div>
              )}

              {/* Scan or Raw OCR Display */}
              <div className="flex-1 overflow-auto p-4 flex flex-col">
                {!activePage ? (
                  <p className="text-sm text-text-dim p-6 text-center">
                    No extracted pages yet. Click &ldquo;Reprocess OCR/AI&rdquo; to extract pages.
                  </p>
                ) : leftTab === 'scan' ? (
                  detail?.document?.mime_type === 'application/pdf' && detail?.originalPreviewUrl ? (
                    <div className="flex-1 flex flex-col min-h-[62vh]">
                      <iframe
                        key={`${detail.document.id}-p${activePage.page_number}`}
                        src={`${detail.originalPreviewUrl}#page=${activePage.page_number}&view=FitH`}
                        title={`${detail.document.display_title} — Page ${activePage.page_number} original PDF`}
                        className="w-full flex-1 min-h-[62vh] rounded border border-rule bg-[#1a1613]"
                      />
                      <div className="mt-2.5 flex flex-wrap gap-4 font-type text-[0.68rem] text-text-dim">
                        <span>Page UUID: {activePage.id.slice(0, 8)}…</span>
                        <span>OCR Confidence: {activePage.ocr_confidence ? `${Math.round(activePage.ocr_confidence * 100)}%` : 'N/A'}</span>
                        <span>Image Quality: {activePage.image_quality_score ? `${Math.round(activePage.image_quality_score * 100)}%` : 'N/A'}</span>
                      </div>
                    </div>
                  ) : (
                    <div className="flex flex-col items-center">
                      {activePage.signed_image_url ? (
                        <img
                          src={activePage.signed_image_url}
                          alt={`Page ${activePage.page_number} scan preview`}
                          style={{ width: `${Math.round(zoom * 100)}%`, maxWidth: 'none' }}
                          className="rounded shadow-lg border border-rule bg-paper"
                        />
                      ) : (
                        <div className="p-8 border border-dashed border-rule rounded text-sm text-text-dim">
                          No rendered preview image available for this page.
                        </div>
                      )}
                      <div className="mt-3 flex flex-wrap gap-4 font-type text-[0.68rem] text-text-dim">
                        <span>Page UUID: {activePage.id.slice(0, 8)}…</span>
                        <span>OCR Confidence: {activePage.ocr_confidence ? `${Math.round(activePage.ocr_confidence * 100)}%` : 'N/A'}</span>
                        <span>Image Quality: {activePage.image_quality_score ? `${Math.round(activePage.image_quality_score * 100)}%` : 'N/A'}</span>
                      </div>
                    </div>
                  )
                ) : (
                  <div className="space-y-4">
                    <div>
                      <h4 className="font-type text-[0.68rem] uppercase text-paper-dim mb-1.5">
                        Original OCR Output (Never Overwritten)
                      </h4>
                      <pre className="whitespace-pre-wrap font-mono text-xs bg-ink-2 border border-rule rounded p-4 text-text leading-relaxed">
                        {activePage.raw_ocr_text || '(empty)'}
                      </pre>
                    </div>
                    {activePage.vision_transcription_text && (
                      <div>
                        <h4 className="font-type text-[0.68rem] uppercase text-amber-300 mb-1.5">
                          Secondary Gemini Vision Review (Independent Suggestion)
                        </h4>
                        <pre className="whitespace-pre-wrap font-mono text-xs bg-amber-950/20 border border-amber-700/50 rounded p-4 text-paper leading-relaxed">
                          {activePage.vision_transcription_text}
                        </pre>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>

            {/* RIGHT: Editable Transcription, Discrepancies, Redaction & Metadata */}
            <div className="overflow-y-auto p-5 space-y-6 bg-ink">
              {/* AI Quality Review Discrepancies */}
              {activePage?.vision_discrepancies?.length > 0 && (
                <div className="bg-amber-950/25 border border-amber-700/60 rounded-[6px] p-4">
                  <div className="flex items-center justify-between gap-2 mb-2">
                    <h3 className="font-type text-xs uppercase tracking-[0.14em] text-amber-300">
                      AI Quality Review Discrepancies (Page {activePage.page_number})
                    </h3>
                    {activePage.vision_transcription_text && (
                      <button
                        type="button"
                        onClick={() =>
                          updateActivePage({
                            approved_transcription: activePage.vision_transcription_text,
                          })
                        }
                        className="px-2.5 py-1 text-[0.68rem] font-type uppercase border border-amber-600 rounded text-amber-200 hover:bg-amber-900/40 cursor-pointer"
                      >
                        Copy Vision Text to Editor
                      </button>
                    )}
                  </div>
                  <ul className="space-y-2 text-xs">
                    {activePage.vision_discrepancies.map((d, i) => (
                      <li key={i} className="bg-ink/80 p-2.5 rounded border border-rule">
                        <span className="font-type uppercase text-amber-300">{d.category}:</span>{' '}
                        <span className="text-text-dim">OCR:</span> <code className="text-text">{d.ocr_value}</code>{' '}
                        <span className="text-text-dim">→ Vision:</span> <code className="text-paper">{d.vision_value}</code>
                        <p className="text-text-dim mt-1">{d.note}</p>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {/* Human-Approved Transcription Editor */}
              {activePage && (
                <div className="space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label htmlFor="approved-transcription" className="font-type text-xs uppercase tracking-[0.14em] text-paper-dim">
                      Approved Transcription — Page {activePage.page_number} of {pagesState.length}
                    </label>
                    <label className="inline-flex items-center gap-2 text-xs text-text cursor-pointer">
                      <input
                        type="checkbox"
                        checked={Boolean(activePage.is_published)}
                        onChange={(e) => updateActivePage({ is_published: e.target.checked })}
                        className="accent-stamp"
                      />
                      <span>Include Page {activePage.page_number} when publishing</span>
                    </label>
                  </div>

                  {pagesState.length > 1 && (
                    <div
                      role="tablist"
                      aria-label="Transcription pages"
                      className="flex flex-wrap items-center justify-between gap-2 bg-ink-2 border border-rule rounded px-2.5 py-2"
                    >
                      <div className="flex items-center gap-1.5 overflow-x-auto">
                        {pagesState.map((p, idx) => (
                          <button
                            key={p.id}
                            type="button"
                            role="tab"
                            aria-selected={idx === activePageIndex}
                            onClick={() => setActivePageIndex(idx)}
                            className={`px-3 py-1 rounded text-xs font-type shrink-0 border transition-colors cursor-pointer ${
                              idx === activePageIndex
                                ? 'bg-stamp text-white border-stamp font-bold'
                                : 'bg-ink text-text-dim border-rule hover:text-text hover:border-paper-dim'
                            }`}
                          >
                            Page {p.page_number}
                            {!p.is_published ? ' (off)' : ''}
                            {p.vision_discrepancies?.length > 0 ? ' ⚠' : ''}
                          </button>
                        ))}
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          disabled={activePageIndex <= 0}
                          onClick={() => setActivePageIndex((i) => Math.max(0, i - 1))}
                          className="px-2 py-1 rounded text-[0.68rem] font-type uppercase border border-rule text-text-dim hover:text-text disabled:opacity-35 cursor-pointer"
                        >
                          ← Prev
                        </button>
                        <button
                          type="button"
                          disabled={activePageIndex >= pagesState.length - 1}
                          onClick={() => setActivePageIndex((i) => Math.min(pagesState.length - 1, i + 1))}
                          className="px-2 py-1 rounded text-[0.68rem] font-type uppercase border border-rule text-text-dim hover:text-text disabled:opacity-35 cursor-pointer"
                        >
                          Next →
                        </button>
                      </div>
                    </div>
                  )}

                  <textarea
                    id="approved-transcription"
                    rows={10}
                    value={activePage.approved_transcription}
                    onChange={(e) => updateActivePage({ approved_transcription: e.target.value })}
                    className="w-full bg-ink-2 border border-rule rounded p-3.5 font-mono text-xs text-text leading-relaxed focus:border-stamp focus:outline-none"
                  />
                </div>
              )}

              {/* Optional Manual Text Redaction Tool (collapsed by default) */}
              <details className="bg-ink-2 border border-rule rounded-[6px] p-4">
                <summary className="font-type text-xs uppercase tracking-[0.14em] text-text-dim hover:text-paper-dim cursor-pointer select-none">
                  Optional: Manual Text Redaction {pendingRedactions.length > 0 ? `(${pendingRedactions.length} queued)` : ''}
                </summary>
                <div className="mt-3 space-y-3">
                  <p className="text-xs text-text-dim">
                    Replaces exact terms with <code className="text-text">[REDACTED]</code> in the public transcription and metadata (note: does not alter pixels on the scanned PDF/image).
                  </p>
                  <div className="flex flex-wrap gap-2">
                    <input
                      type="text"
                      value={redactionTerm}
                      onChange={(e) => setRedactionTerm(e.target.value)}
                      placeholder="Exact text to redact…"
                      className="flex-1 min-w-[200px] bg-ink border border-rule rounded px-3 py-1.5 text-xs text-text"
                    />
                    <input
                      type="text"
                      value={redactionReason}
                      onChange={(e) => setRedactionReason(e.target.value)}
                      placeholder="Reason (optional)"
                      className="w-44 bg-ink border border-rule rounded px-3 py-1.5 text-xs text-text"
                    />
                    <button
                      type="button"
                      disabled={!redactionTerm.trim()}
                      onClick={() => addRedactionRule(redactionTerm, redactionReason)}
                      className="px-3 py-1.5 text-xs font-type uppercase bg-stamp text-white rounded hover:bg-stamp-hover disabled:opacity-40 cursor-pointer"
                    >
                      + Add Redaction
                    </button>
                  </div>
                  {pendingRedactions.length > 0 && (
                    <div className="flex flex-wrap gap-2 pt-1">
                      {pendingRedactions.map((r, i) => (
                        <span
                          key={i}
                          className="inline-flex items-center gap-2 bg-stamp/20 border border-stamp text-xs px-2.5 py-1 rounded"
                        >
                          <span>Redact: &ldquo;{r.term}&rdquo;</span>
                          <button
                            type="button"
                            onClick={() => setPendingRedactions((prev) => prev.filter((_, idx) => idx !== i))}
                            className="text-text hover:text-white cursor-pointer"
                            aria-label="Remove pending redaction"
                          >
                            ×
                          </button>
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              </details>

              {/* Structured Metadata Editor (Facts vs AI Suggestions clearly separated) */}
              <div className="bg-ink-2 border border-rule rounded-[6px] p-4 space-y-4">
                <h3 className="font-type text-xs uppercase tracking-[0.16em] text-paper-dim">
                  Editable Metadata &amp; Classification
                </h3>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                  <div className="sm:col-span-2">
                    <label className="block font-type uppercase text-text-dim mb-1">Display Title</label>
                    <input
                      type="text"
                      value={title}
                      onChange={(e) => setTitle(e.target.value)}
                      className="w-full bg-ink border border-rule rounded px-3 py-2 text-sm text-text"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block font-type uppercase text-text-dim mb-1">Description / Summary</label>
                    <textarea
                      rows={4}
                      value={description}
                      onChange={(e) => setDescription(e.target.value)}
                      className="w-full bg-ink border border-rule rounded px-3 py-2 text-sm text-text resize-y"
                    />
                  </div>
                  <div>
                    <label className="block font-type uppercase text-text-dim mb-1">Document Type</label>
                    <select
                      value={documentType}
                      onChange={(e) => setDocumentType(e.target.value)}
                      className="w-full bg-ink border border-rule rounded px-3 py-2 text-sm text-text"
                    >
                      {DOCUMENT_TYPES.map((t) => (
                        <option key={t.value} value={t.value}>{t.label}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block font-type uppercase text-text-dim mb-1">Source Classification</label>
                    <select
                      value={sourceClassification}
                      onChange={(e) => setSourceClassification(e.target.value)}
                      className="w-full bg-ink border border-rule rounded px-3 py-2 text-sm text-text"
                    >
                      {SOURCE_CLASSIFICATIONS.map((s) => (
                        <option key={s.value} value={s.value}>{s.label}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block font-type uppercase text-text-dim mb-1">
                      {getHistoricalDateFieldMeta(datePrecision).label}
                    </label>
                    <input
                      type="text"
                      value={dateRaw}
                      onChange={(e) => handleDateRawChange(e.target.value)}
                      placeholder={getHistoricalDateFieldMeta(datePrecision).placeholder}
                      className="w-full bg-ink border border-rule rounded px-3 py-2 text-sm text-text"
                    />
                    {dateHint && (
                      <p className="mt-1 text-[0.68rem] font-type text-emerald-300/90">
                        {dateHint}
                      </p>
                    )}
                  </div>
                  <div>
                    <label className="block font-type uppercase text-text-dim mb-1">Date Precision</label>
                    <select
                      value={datePrecision}
                      onChange={(e) => handleDatePrecisionChange(e.target.value)}
                      className="w-full bg-ink border border-rule rounded px-3 py-2 text-sm text-text"
                    >
                      {DATE_PRECISIONS.map((p) => (
                        <option key={p.value} value={p.value}>{p.label}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block font-type uppercase text-text-dim mb-1">Collection</label>
                    <select
                      value={showNewCollection ? '__new__' : collectionId}
                      onChange={(e) => {
                        if (e.target.value === '__new__') {
                          setShowNewCollection(true);
                        } else {
                          setShowNewCollection(false);
                          setCollectionId(e.target.value);
                        }
                      }}
                      className="w-full bg-ink border border-rule rounded px-3 py-2 text-sm text-text"
                    >
                      <option value="">None</option>
                      {collections.map((c) => (
                        <option key={c.id} value={c.id}>{c.name}</option>
                      ))}
                      <option value="__new__">+ Create new collection…</option>
                    </select>
                    {showNewCollection && (
                      <div className="flex gap-1.5 mt-2">
                        <input
                          type="text"
                          value={newCollectionName}
                          onChange={(e) => setNewCollectionName(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              handleCreateCollection();
                            }
                          }}
                          placeholder="e.g. From the Box"
                          className="flex-1 bg-ink border border-paper-dim rounded px-2.5 py-1.5 text-xs text-text"
                          autoFocus
                        />
                        <button
                          type="button"
                          disabled={creatingCollection || !newCollectionName.trim()}
                          onClick={handleCreateCollection}
                          className="px-2.5 py-1.5 text-xs font-type uppercase bg-stamp text-white rounded hover:bg-stamp-hover disabled:opacity-40 cursor-pointer"
                        >
                          {creatingCollection ? '…' : 'Create'}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setShowNewCollection(false);
                            setNewCollectionName('');
                          }}
                          className="px-2 py-1.5 text-xs font-type border border-rule rounded text-text-dim hover:text-text cursor-pointer"
                        >
                          ×
                        </button>
                      </div>
                    )}
                  </div>
                  <div>
                    <label className="block font-type uppercase text-text-dim mb-1">Access Level</label>
                    <select
                      value={accessLevel}
                      onChange={(e) => setAccessLevel(e.target.value)}
                      className="w-full bg-ink border border-rule rounded px-3 py-2 text-sm text-text"
                    >
                      {ACCESS_LEVELS.map((a) => (
                        <option key={a.value} value={a.value}>{a.label}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block font-type uppercase text-text-dim mb-1">People (Comma-Separated · Never Auto-Merged)</label>
                    <input
                      type="text"
                      value={peopleText}
                      onChange={(e) => setPeopleText(e.target.value)}
                      className="w-full bg-ink border border-rule rounded px-3 py-2 text-sm text-text"
                    />
                  </div>
                  <div>
                    <label className="block font-type uppercase text-text-dim mb-1">Organizations</label>
                    <input
                      type="text"
                      value={orgsText}
                      onChange={(e) => setOrgsText(e.target.value)}
                      className="w-full bg-ink border border-rule rounded px-3 py-2 text-sm text-text"
                    />
                  </div>
                  <div>
                    <label className="block font-type uppercase text-text-dim mb-1">Locations</label>
                    <input
                      type="text"
                      value={locationsText}
                      onChange={(e) => setLocationsText(e.target.value)}
                      className="w-full bg-ink border border-rule rounded px-3 py-2 text-sm text-text"
                    />
                  </div>
                  <div>
                    <label className="block font-type uppercase text-text-dim mb-1">Keywords</label>
                    <input
                      type="text"
                      value={keywordsText}
                      onChange={(e) => setKeywordsText(e.target.value)}
                      className="w-full bg-ink border border-rule rounded px-3 py-2 text-sm text-text"
                    />
                  </div>
                </div>

                {/* Provenance distinction: Extracted Facts vs AI Inferences */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-rule text-[0.72rem]">
                  <div className="bg-ink p-3 rounded border border-rule">
                    <span className="font-type uppercase text-emerald-300 block mb-1">
                      Extracted Facts (Verbatim From Text)
                    </span>
                    <pre className="whitespace-pre-wrap text-text-dim overflow-x-auto">
                      {JSON.stringify(detail?.document?.extracted_metadata || {}, null, 2)}
                    </pre>
                  </div>
                  <div className="bg-ink p-3 rounded border border-rule">
                    <span className="font-type uppercase text-paper-dim block mb-1">
                      AI Inferences &amp; Suggestions (Verify)
                    </span>
                    <pre className="whitespace-pre-wrap text-text-dim overflow-x-auto">
                      {JSON.stringify(detail?.document?.inferred_metadata || {}, null, 2)}
                    </pre>
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Action Footer */}
        <div className="bg-ink-2 px-5 py-3.5 border-t border-rule space-y-2.5">
          {(error || notice) && (
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <div>
                {error && <p role="alert" className="text-stamp font-bold">⚠ {error}</p>}
                {notice && <p role="status" className="text-emerald-300 font-type">✓ {notice}</p>}
              </div>
              {notice && !hasUnsavedChanges && (
                <button
                  type="button"
                  onClick={onClose}
                  className="px-3 py-1 text-[0.68rem] font-type uppercase border border-emerald-700/70 text-emerald-200 rounded hover:bg-emerald-900/30 cursor-pointer"
                >
                  Done · Back to Archive
                </button>
              )}
            </div>
          )}
          <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={saving || loading}
              onClick={() => submitReview('reject')}
              className="px-3.5 py-2 text-xs font-type uppercase border border-stamp/60 text-stamp rounded hover:bg-stamp/15 cursor-pointer disabled:opacity-40"
            >
              Reject
            </button>
            {isAlreadyPublished && (
              <button
                type="button"
                disabled={saving || loading}
                onClick={() => submitReview('unpublish')}
                className="px-3.5 py-2 text-xs font-type uppercase border border-amber-600/70 text-amber-300 rounded hover:bg-amber-900/30 cursor-pointer disabled:opacity-40"
              >
                Remove from Public Search
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              disabled={saving || loading || !hasUnsavedChanges}
              onClick={() => submitReview('save_draft')}
              className="btn btn-ghost py-2 px-4 text-xs cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed"
            >
              Save Draft
            </button>
            {!isAlreadyPublished && (
              <button
                type="button"
                disabled={saving || loading}
                onClick={() => submitReview('approve_private')}
                className={`px-4 py-2 text-xs font-display font-bold uppercase border rounded cursor-pointer disabled:opacity-40 ${
                  sourceClassification === 'book_narrative'
                    ? 'bg-emerald-900/50 border-emerald-500 text-emerald-200 hover:bg-emerald-900/80'
                    : 'border-paper-dim text-paper hover:bg-paper/10'
                }`}
              >
                {sourceClassification === 'book_narrative'
                  ? 'Approve as Private Book Knowledge'
                  : 'Approve (Keep Private)'}
              </button>
            )}
            <button
              type="button"
              disabled={saving || loading || (isAlreadyPublished && !hasUnsavedChanges)}
              onClick={() => submitReview('approve_publish')}
              className={`py-2 px-5 text-xs font-display font-bold uppercase tracking-[0.05em] rounded-[3px] transition ${
                isAlreadyPublished && !hasUnsavedChanges
                  ? 'bg-rule text-text-dim cursor-not-allowed'
                  : 'btn btn-primary cursor-pointer disabled:opacity-40'
              }`}
            >
              {saving
                ? 'Publishing & Indexing…'
                : isAlreadyPublished && !hasUnsavedChanges
                ? '✓ Published (Up to Date)'
                : isAlreadyPublished
                ? 'Save & Republish Changes'
                : 'Approve & Publish Selected Pages'}
            </button>
          </div>
          </div>
        </div>
      </div>
    </div>
  );
}
