import { useEffect, useRef, useState } from 'react';
import { ALLOWED_EXTENSIONS, DOCUMENT_TYPES, SOURCE_CLASSIFICATIONS } from '../../lib/ask-fred/constants';

async function computeFileSha256Browser(file) {
  if (typeof window === 'undefined' || !window.crypto?.subtle) return null;
  try {
    const buffer = await file.arrayBuffer();
    const hashBuffer = await window.crypto.subtle.digest('SHA-256', buffer);
    return Array.from(new Uint8Array(hashBuffer))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  } catch {
    return null;
  }
}

export default function ArchiveUploadPanel({
  collections,
  resolvedDocumentIds = [],
  onCollectionCreated,
  onUploadFinished,
  onOpenReview,
}) {
  const fileInputRef = useRef(null);
  const xhrMapRef = useRef(new Map());

  const [isDragging, setIsDragging] = useState(false);
  const [documentType, setDocumentType] = useState('other');
  const [sourceClassification, setSourceClassification] = useState('original_archive_document');
  const [collectionId, setCollectionId] = useState('');
  const [manualTitle, setManualTitle] = useState('');
  const [manualDate, setManualDate] = useState('');
  const [manualNotes, setManualNotes] = useState('');

  const [newColName, setNewColName] = useState('');
  const [showNewColInput, setShowNewColInput] = useState(false);
  const [creatingCol, setCreatingCol] = useState(false);

  const [queue, setQueue] = useState([]);

  // Automatically clear items from the upload progress list once reviewed & published/approved/rejected
  useEffect(() => {
    if (!resolvedDocumentIds || resolvedDocumentIds.length === 0) return;
    const resolvedSet = new Set(resolvedDocumentIds);
    setQueue((prev) => {
      const next = prev.filter((item) => !item.documentId || !resolvedSet.has(item.documentId));
      return next.length === prev.length ? prev : next;
    });
  }, [resolvedDocumentIds]);

  const updateItem = (localId, patch) => {
    setQueue((prev) => prev.map((item) => (item.localId === localId ? { ...item, ...patch } : item)));
  };

  const processSingleUpload = async (item) => {
    const { localId, file, options } = item;
    updateItem(localId, { status: 'hashing', progress: 5, error: null });

    try {
      const sha256Checksum = await computeFileSha256Browser(file);

      // Step 1: Request direct-to-storage signed upload URL
      updateItem(localId, { status: 'initializing', progress: 12 });
      const initRes = await fetch('/api/admin/archive/uploads/init', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          filename: file.name,
          fileSizeBytes: file.size,
          mimeType: file.type,
          sha256Checksum,
          documentType: options.documentType,
          sourceClassification: options.sourceClassification,
          collectionId: options.collectionId || null,
          displayTitle: options.manualTitle || undefined,
          documentDateRaw: options.manualDate || undefined,
          description: options.manualNotes || undefined,
        }),
      });

      const initData = await initRes.json();
      if (!initRes.ok) {
        throw new Error(initData.error || 'Upload initialization failed.');
      }

      const documentId = initData.document.id;
      updateItem(localId, {
        documentId,
        duplicateWarning: initData.duplicateWarning,
        status: 'uploading',
        progress: 20,
      });

      // Step 2: Direct-to-storage PUT upload with live progress
      await new Promise((resolve, reject) => {
        const xhr = new XMLHttpRequest();
        xhrMapRef.current.set(localId, xhr);
        xhr.open(initData.upload.method || 'PUT', initData.upload.url, true);
        if (initData.upload.headers) {
          Object.entries(initData.upload.headers).forEach(([k, v]) => {
            xhr.setRequestHeader(k, v);
          });
        }
        xhr.upload.onprogress = (ev) => {
          if (ev.lengthComputable) {
            const pct = Math.min(82, 20 + Math.round((ev.loaded / ev.total) * 62));
            updateItem(localId, { progress: pct });
          }
        };
        xhr.onload = () => {
          xhrMapRef.current.delete(localId);
          if (xhr.status >= 200 && xhr.status < 300) {
            resolve();
          } else {
            let msg = `Storage upload failed (${xhr.status})`;
            try {
              const parsed = JSON.parse(xhr.responseText);
              if (parsed.error) msg = parsed.error;
            } catch {}
            reject(new Error(msg));
          }
        };
        xhr.onerror = () => {
          xhrMapRef.current.delete(localId);
          reject(new Error('Network error during storage upload.'));
        };
        xhr.onabort = () => {
          xhrMapRef.current.delete(localId);
          reject(new Error('CANCELLED'));
        };
        xhr.send(file);
      });

      // Step 3: Trigger durable automated pipeline (OCR, quality check, Vision, metadata)
      updateItem(localId, { status: 'processing', progress: 88 });
      const completeRes = await fetch('/api/admin/archive/uploads/complete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          documentId,
          manualCategory: options.documentType !== 'other' ? options.documentType : null,
        }),
      });
      const completeData = await completeRes.json();
      if (!completeRes.ok || completeData.ok === false) {
        throw new Error(completeData.error || 'Processing failed.');
      }

      updateItem(localId, {
        status: completeData.duplicate ? 'duplicate' : 'completed',
        progress: 100,
        jobId: completeData.job?.id || null,
        summary: completeData.duplicate
          ? 'Exact duplicate detected — paid OCR skipped.'
          : `Processed (${completeData.document?.page_count || 0} page(s)) — ready for review (Private).`,
      });

      onUploadFinished?.();
    } catch (err) {
      if (err.message === 'CANCELLED') {
        updateItem(localId, { status: 'cancelled', progress: 0, error: 'Upload cancelled.' });
      } else {
        updateItem(localId, { status: 'failed', error: err.message || 'Upload failed.' });
      }
    }
  };

  const enqueueFiles = (fileList) => {
    const files = Array.from(fileList || []);
    if (files.length === 0) return;

    const batchOptions = {
      documentType,
      sourceClassification,
      collectionId,
      // Only apply manual title when uploading a single file
      manualTitle: files.length === 1 ? manualTitle.trim() : '',
      manualDate: manualDate.trim(),
      manualNotes: manualNotes.trim(),
    };

    const newItems = files.map((file) => ({
      localId: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      file,
      filename: file.name,
      sizeBytes: file.size,
      status: 'queued',
      progress: 0,
      error: null,
      summary: null,
      documentId: null,
      options: batchOptions,
    }));

    setQueue((prev) => [...newItems, ...prev]);

    // Upload files concurrently in batches of 3 to stay smooth on home broadband
    const runBatch = async () => {
      const concurrency = 3;
      let idx = 0;
      const workers = Array.from({ length: Math.min(concurrency, newItems.length) }, async () => {
        while (idx < newItems.length) {
          const current = newItems[idx];
          idx += 1;
          await processSingleUpload(current);
        }
      });
      await Promise.all(workers);
    };
    runBatch();

    if (files.length === 1) {
      setManualTitle('');
    }
  };

  const handleCancelItem = (localId) => {
    const xhr = xhrMapRef.current.get(localId);
    if (xhr) {
      xhr.abort();
    } else {
      updateItem(localId, { status: 'cancelled', error: 'Cancelled before upload started.' });
    }
  };

  const handleCreateCollection = async (e) => {
    e.preventDefault();
    if (!newColName.trim()) return;
    setCreatingCol(true);
    try {
      const res = await fetch('/api/admin/archive/collections', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: newColName.trim(), is_public: true }),
      });
      const data = await res.json();
      if (res.ok && data.collection) {
        setCollectionId(data.collection.id);
        setNewColName('');
        setShowNewColInput(false);
        onCollectionCreated?.(data.collection);
      }
    } finally {
      setCreatingCol(false);
    }
  };

  return (
    <section aria-label="Document upload workspace" className="space-y-6">
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Dropzone */}
        <div className="lg:col-span-2 bg-ink-2 border border-rule rounded-[6px] p-6">
          <div className="flex items-center justify-between gap-2 mb-4">
            <div>
              <h2 className="font-display font-bold text-xl text-text">Upload Archival Documents</h2>
              <p className="text-xs text-text-dim mt-1">
                Direct-to-storage encrypted upload. Originals are preserved untouched and default to <strong className="text-paper">Private</strong>.
              </p>
            </div>
            <span className="font-type text-[0.65rem] uppercase tracking-[0.14em] text-paper-dim">
              Max 200 MB / file
            </span>
          </div>

          <div
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragging(true);
            }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setIsDragging(false);
              enqueueFiles(e.dataTransfer.files);
            }}
            className={`border-2 border-dashed rounded-[6px] p-10 text-center transition-colors ${
              isDragging
                ? 'border-stamp bg-stamp/10'
                : 'border-rule hover:border-paper-dim bg-ink/60'
            }`}
          >
            <p className="font-display font-bold text-lg text-text">
              Drag &amp; drop historical files here
            </p>
            <p className="text-sm text-text-dim mt-1">
              Supports multiple simultaneous files &amp; batch uploads: {ALLOWED_EXTENSIONS.join(', ').toUpperCase()}
            </p>
            <input
              ref={fileInputRef}
              type="file"
              multiple
              accept={ALLOWED_EXTENSIONS.join(',')}
              className="sr-only"
              onChange={(e) => {
                enqueueFiles(e.target.files);
                e.target.value = '';
              }}
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="btn btn-primary mt-5 cursor-pointer"
            >
              Select Files to Upload
            </button>
            <p className="font-type text-[0.68rem] text-text-dim mt-4">
              No manual renaming, OCR, or chunking needed — handled automatically.
            </p>
          </div>
        </div>

        {/* Optional Metadata & Collection Pre-Assignment */}
        <div className="bg-ink-2 border border-rule rounded-[6px] p-6 space-y-4">
          <h3 className="font-type text-xs uppercase tracking-[0.16em] text-paper-dim">
            Optional Batch Defaults
          </h3>

          <div>
            <label htmlFor="upload-category" className="block text-xs font-type uppercase text-text-dim mb-1">
              Document Category
            </label>
            <select
              id="upload-category"
              value={documentType}
              onChange={(e) => setDocumentType(e.target.value)}
              className="w-full bg-ink border border-rule rounded px-3 py-2 text-sm text-text"
            >
              <option value="other">Auto-detect automatically</option>
              {DOCUMENT_TYPES.filter((t) => t.value !== 'other').map((t) => (
                <option key={t.value} value={t.value}>
                  {t.label}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="upload-source-class" className="block text-xs font-type uppercase text-text-dim mb-1">
              Source Classification
            </label>
            <select
              id="upload-source-class"
              value={sourceClassification}
              onChange={(e) => setSourceClassification(e.target.value)}
              className="w-full bg-ink border border-rule rounded px-3 py-2 text-sm text-text"
            >
              {SOURCE_CLASSIFICATIONS.map((s) => (
                <option key={s.value} value={s.value}>
                  {s.label}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="upload-collection" className="block text-xs font-type uppercase text-text-dim mb-1">
              Collection (Optional)
            </label>
            <select
              id="upload-collection"
              value={showNewColInput ? '__new__' : collectionId}
              onChange={(e) => {
                if (e.target.value === '__new__') {
                  setShowNewColInput(true);
                } else {
                  setShowNewColInput(false);
                  setCollectionId(e.target.value);
                }
              }}
              className="w-full bg-ink border border-rule rounded px-3 py-2 text-sm text-text"
            >
              <option value="">No collection assigned</option>
              {collections.map((col) => (
                <option key={col.id} value={col.id}>
                  {col.name}
                </option>
              ))}
              <option value="__new__">+ Create new collection…</option>
            </select>

            {showNewColInput && (
              <form onSubmit={handleCreateCollection} className="flex gap-2 mt-2">
                <input
                  type="text"
                  value={newColName}
                  onChange={(e) => setNewColName(e.target.value)}
                  placeholder="e.g. From the Box"
                  aria-label="New collection name"
                  autoFocus
                  className="flex-1 bg-ink border border-paper-dim rounded px-2.5 py-1.5 text-xs text-text"
                />
                <button
                  type="submit"
                  disabled={creatingCol || !newColName.trim()}
                  className="px-3 py-1.5 text-xs font-type uppercase bg-stamp text-white rounded hover:bg-stamp-hover disabled:opacity-40 cursor-pointer"
                >
                  {creatingCol ? '…' : 'Create'}
                </button>
              </form>
            )}
          </div>

          <div>
            <label htmlFor="upload-manual-title" className="block text-xs font-type uppercase text-text-dim mb-1">
              Title Override (Single File)
            </label>
            <input
              id="upload-manual-title"
              type="text"
              value={manualTitle}
              onChange={(e) => setManualTitle(e.target.value)}
              placeholder="Leave blank to auto-suggest"
              className="w-full bg-ink border border-rule rounded px-3 py-2 text-sm text-text"
            />
          </div>

          <div>
            <label htmlFor="upload-manual-date" className="block text-xs font-type uppercase text-text-dim mb-1">
              Historical Date Note (Optional)
            </label>
            <input
              id="upload-manual-date"
              type="text"
              value={manualDate}
              onChange={(e) => setManualDate(e.target.value)}
              placeholder="e.g. Oct 30, 1959 or circa 1961"
              className="w-full bg-ink border border-rule rounded px-3 py-2 text-sm text-text"
            />
          </div>

          <div>
            <label htmlFor="upload-manual-notes" className="block text-xs font-type uppercase text-text-dim mb-1">
              Archivist Notes (Optional)
            </label>
            <textarea
              id="upload-manual-notes"
              rows={2}
              value={manualNotes}
              onChange={(e) => setManualNotes(e.target.value)}
              placeholder="Context about where in The Box this was found…"
              className="w-full bg-ink border border-rule rounded px-3 py-2 text-sm text-text"
            />
          </div>
        </div>
      </div>

      {/* Active Upload Progress Queue */}
      {queue.length > 0 && (
        <div className="bg-ink-2 border border-rule rounded-[6px] p-5">
          <div className="flex items-center justify-between mb-3">
            <h3 className="font-type text-xs uppercase tracking-[0.16em] text-paper-dim">
              Upload &amp; Ingestion Progress ({queue.length})
            </h3>
            <button
              type="button"
              onClick={() => setQueue((prev) => prev.filter((i) => i.status === 'uploading' || i.status === 'processing'))}
              className="text-xs font-type text-text-dim hover:text-text cursor-pointer"
            >
              Clear Finished
            </button>
          </div>
          <ul className="space-y-3">
            {queue.map((item) => (
              <li key={item.localId} className="bg-ink border border-rule rounded p-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0">
                    <span className="font-display font-bold text-sm text-text truncate block">
                      {item.filename}
                    </span>
                    <span className="font-type text-[0.68rem] text-text-dim uppercase">
                      {(item.sizeBytes / 1024).toFixed(1)} KB · {item.status}
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    {(item.status === 'uploading' || item.status === 'queued') && (
                      <button
                        type="button"
                        onClick={() => handleCancelItem(item.localId)}
                        className="px-2.5 py-1 text-xs font-type uppercase border border-rule rounded text-text-dim hover:text-text cursor-pointer"
                      >
                        Cancel
                      </button>
                    )}
                    {(item.status === 'failed' || item.status === 'cancelled') && (
                      <button
                        type="button"
                        onClick={() => processSingleUpload(item)}
                        className="px-2.5 py-1 text-xs font-type uppercase bg-stamp text-white rounded hover:bg-stamp-hover cursor-pointer"
                      >
                        Retry
                      </button>
                    )}
                    {item.status === 'completed' && item.documentId && onOpenReview && (
                      <button
                        type="button"
                        onClick={() => onOpenReview(item.documentId)}
                        className="px-2.5 py-1 text-xs font-type uppercase bg-paper text-ink font-bold rounded hover:bg-paper-dim cursor-pointer"
                      >
                        Review Document →
                      </button>
                    )}
                  </div>
                </div>

                {/* Progress Bar */}
                <div className="mt-2 h-1.5 w-full bg-ink-2 rounded overflow-hidden">
                  <div
                    className={`h-full transition-all duration-200 ${
                      item.status === 'failed'
                        ? 'bg-stamp'
                        : item.status === 'completed'
                        ? 'bg-emerald-500'
                        : item.status === 'duplicate'
                        ? 'bg-amber-400'
                        : 'bg-paper'
                    }`}
                    style={{ width: `${item.progress}%` }}
                  />
                </div>

                {item.duplicateWarning && (
                  <p className="mt-2 text-xs text-amber-300 font-type">
                    Duplicate checksum matched existing file: &ldquo;{item.duplicateWarning.display_title}&rdquo;
                  </p>
                )}
                {item.summary && (
                  <p className="mt-2 text-xs text-emerald-300">{item.summary}</p>
                )}
                {item.error && (
                  <p className="mt-2 text-xs text-stamp">{item.error}</p>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
