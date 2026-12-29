import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import SafeMarkdown from '../ask-fred/SafeMarkdown';

function statusBadge(status) {
  if (status === 'approved') {
    return 'bg-emerald-950/60 text-emerald-300 border-emerald-700/60';
  }
  if (status === 'needs_refresh') {
    return 'bg-amber-950/60 text-amber-300 border-amber-700/60';
  }
  return 'bg-ink text-text-dim border-rule';
}

export default function ArchivePresetsPanel() {
  const [presets, setPresets] = useState([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  // Editor state for the currently expanded preset
  const [editingId, setEditingId] = useState(null);
  const [editQuestion, setEditQuestion] = useState('');
  const [editAnswer, setEditAnswer] = useState('');
  const [previewMode, setPreviewMode] = useState(false);

  // New preset form
  const [newQuestion, setNewQuestion] = useState('');

  const loadPresets = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await fetch('/api/admin/archive/presets');
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to load preset questions.');
      setPresets(data.presets || []);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadPresets();
  }, [loadPresets]);

  const startEditing = (preset) => {
    setEditingId(preset.id);
    setEditQuestion(preset.question || '');
    setEditAnswer(preset.answer || '');
    setPreviewMode(false);
    setError('');
    setNotice('');
  };

  const handleCreate = async (e) => {
    e.preventDefault();
    if (!newQuestion.trim()) return;
    setBusyId('new');
    setError('');
    setNotice('');
    try {
      const res = await fetch('/api/admin/archive/presets', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'create',
          question: newQuestion.trim(),
          display_order: presets.length + 1,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to add preset question.');
      setNewQuestion('');
      setNotice('Added new preset question as draft.');
      await loadPresets();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusyId(null);
    }
  };

  const handleGenerateDraft = async (preset) => {
    setBusyId(preset.id);
    setError('');
    setNotice('');
    try {
      const res = await fetch('/api/admin/archive/presets', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'generate_draft', id: preset.id }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to generate draft.');
      setNotice('Draft answer generated with verified citations. Review, edit if needed, and click Approve.');
      await loadPresets();
      if (data.preset) {
        startEditing(data.preset);
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setBusyId(null);
    }
  };

  const handleSave = async (preset, statusOverride = null) => {
    setBusyId(preset.id);
    setError('');
    setNotice('');
    try {
      const isCurrentlyEditing = editingId === preset.id;
      const res = await fetch('/api/admin/archive/presets', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: preset.id,
          question: isCurrentlyEditing ? editQuestion : preset.question,
          answer: isCurrentlyEditing ? editAnswer : preset.answer,
          status: statusOverride || (isCurrentlyEditing ? 'draft' : preset.status),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to save preset.');
      setNotice(
        statusOverride === 'approved'
          ? 'Preset approved and live for readers (zero AI cost, excluded from daily limit).'
          : 'Draft saved.'
      );
      await loadPresets();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusyId(null);
    }
  };

  const handleToggleEnabled = async (preset) => {
    setBusyId(preset.id);
    setError('');
    setNotice('');
    try {
      const res = await fetch('/api/admin/archive/presets', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: preset.id, is_enabled: !preset.is_enabled }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to toggle preset.');
      await loadPresets();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusyId(null);
    }
  };

  const handleMove = async (index, direction) => {
    const targetIdx = index + direction;
    if (targetIdx < 0 || targetIdx >= presets.length) return;
    const reordered = [...presets];
    const [moved] = reordered.splice(index, 1);
    reordered.splice(targetIdx, 0, moved);
    setPresets(reordered);

    try {
      await fetch('/api/admin/archive/presets', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'reorder',
          orderedIds: reordered.map((p) => p.id),
        }),
      });
    } catch (err) {
      setError(err.message);
      await loadPresets();
    }
  };

  const handleDelete = async (preset) => {
    if (!window.confirm(`Delete preset question "${preset.question}"?`)) return;
    setBusyId(preset.id);
    setError('');
    try {
      const res = await fetch(`/api/admin/archive/presets?id=${encodeURIComponent(preset.id)}`, {
        method: 'DELETE',
      });
      if (!res.ok) {
        const data = await res.json();
        throw new Error(data.error || 'Failed to delete preset.');
      }
      if (editingId === preset.id) setEditingId(null);
      await loadPresets();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusyId(null);
    }
  };

  return (
    <section aria-label="Preset questions management" className="space-y-6">
      <div className="bg-ink-2 border border-rule rounded-[6px] p-5 flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1 max-w-2xl">
          <h2 className="font-display font-bold text-lg text-text">
            Pre-Approved Preset Questions (Zero AI Cost)
          </h2>
          <p className="text-xs text-text-dim leading-relaxed">
            Readers only see <strong className="text-emerald-300">Approved &amp; Enabled</strong> presets. Clicking or typing an approved preset serves the saved answer immediately with $0 AI cost and does not count toward the reader&apos;s 10 free daily questions. Whenever a cited document is updated or unpublished, affected presets are flagged <strong className="text-amber-300">Needs Refresh</strong> (and hidden immediately if a cited document is unpublished).
          </p>
        </div>
        <button
          type="button"
          onClick={loadPresets}
          className="px-3 py-1.5 text-xs font-type uppercase border border-rule rounded text-paper-dim hover:text-text cursor-pointer"
        >
          {loading ? 'Refreshing…' : 'Refresh'}
        </button>
      </div>

      {/* Add new preset */}
      <form
        onSubmit={handleCreate}
        className="bg-ink-2 border border-rule rounded-[6px] p-4 flex flex-wrap gap-3"
      >
        <input
          type="text"
          value={newQuestion}
          onChange={(e) => setNewQuestion(e.target.value)}
          placeholder="Add a new example research question…"
          className="flex-1 min-w-[240px] bg-ink border border-rule rounded px-3.5 py-2 text-sm text-text"
        />
        <button
          type="submit"
          disabled={!newQuestion.trim() || busyId === 'new'}
          className="px-4 py-2 text-xs font-type uppercase bg-stamp text-white rounded hover:bg-stamp-hover disabled:opacity-40 cursor-pointer"
        >
          + Add Preset Question
        </button>
      </form>

      {error && (
        <p role="alert" className="text-xs font-type text-stamp bg-stamp/10 border border-stamp/50 rounded p-3">
          {error}
        </p>
      )}
      {notice && (
        <p role="status" className="text-xs font-type text-emerald-300 bg-emerald-950/40 border border-emerald-700/60 rounded p-3">
          {notice}
        </p>
      )}

      {loading && presets.length === 0 ? (
        <div className="bg-ink-2 border border-rule rounded-[6px] p-8 text-center font-type text-xs text-text-dim">
          Loading preset questions…
        </div>
      ) : (
        <div className="space-y-4">
          {presets.map((preset, idx) => {
            const isEditing = editingId === preset.id;
            const isBusy = busyId === preset.id;

            return (
              <article
                key={preset.id}
                className="bg-ink-2 border border-rule rounded-[6px] p-5 space-y-4"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="space-y-1.5 min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2 text-[0.65rem] font-type uppercase">
                      <span className="text-text-dim">#{idx + 1}</span>
                      <span className={`px-2 py-0.5 rounded border ${statusBadge(preset.status)}`}>
                        {String(preset.status || 'draft').replace(/_/g, ' ')}
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded border ${
                          preset.is_enabled
                            ? 'bg-ink border-rule text-paper-dim'
                            : 'bg-stamp/15 border-stamp/50 text-stamp'
                        }`}
                      >
                        {preset.is_enabled ? 'Enabled' : 'Disabled'}
                      </span>
                      {preset.updated_at && (
                        <span className="text-text-dim normal-case">
                          Updated {new Date(preset.updated_at).toLocaleString()}
                        </span>
                      )}
                    </div>
                    <h3 className="font-display font-bold text-base text-text">
                      {preset.question}
                    </h3>
                  </div>

                  {/* Controls */}
                  <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      disabled={idx === 0}
                      onClick={() => handleMove(idx, -1)}
                      title="Move up"
                      className="px-2 py-1 text-xs font-type border border-rule rounded text-text-dim hover:text-text disabled:opacity-30 cursor-pointer"
                    >
                      ↑
                    </button>
                    <button
                      type="button"
                      disabled={idx === presets.length - 1}
                      onClick={() => handleMove(idx, 1)}
                      title="Move down"
                      className="px-2 py-1 text-xs font-type border border-rule rounded text-text-dim hover:text-text disabled:opacity-30 cursor-pointer"
                    >
                      ↓
                    </button>
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => handleToggleEnabled(preset)}
                      className="px-2.5 py-1 text-[0.68rem] font-type uppercase border border-rule rounded text-paper-dim hover:text-text cursor-pointer"
                    >
                      {preset.is_enabled ? 'Turn Off' : 'Turn On'}
                    </button>
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => handleGenerateDraft(preset)}
                      className="px-2.5 py-1 text-[0.68rem] font-type uppercase border border-paper-dim/50 rounded text-paper hover:bg-paper/10 cursor-pointer disabled:opacity-40"
                    >
                      {isBusy ? 'Generating…' : 'Generate Draft'}
                    </button>
                    <button
                      type="button"
                      onClick={() => (isEditing ? setEditingId(null) : startEditing(preset))}
                      className="px-2.5 py-1 text-[0.68rem] font-type uppercase bg-ink border border-rule rounded text-text hover:border-paper-dim cursor-pointer"
                    >
                      {isEditing ? 'Close' : 'Edit / Preview'}
                    </button>
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => handleDelete(preset)}
                      className="px-2 py-1 text-[0.68rem] font-type uppercase border border-rule rounded text-text-dim hover:text-stamp cursor-pointer"
                    >
                      Delete
                    </button>
                  </div>
                </div>

                {/* Citations summary */}
                {preset.citations?.length > 0 && (
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span className="font-type text-[0.64rem] uppercase text-text-dim">
                      Citations ({preset.citations.length}):
                    </span>
                    {preset.citations.map((c, ci) => (
                      <Link
                        key={`${preset.id}-c-${ci}`}
                        href={c.internal_url || `/archive/document/${c.document_id}`}
                        target="_blank"
                        className="px-2 py-0.5 rounded bg-ink border border-rule text-paper hover:border-paper-dim"
                      >
                        {c.document_title}
                        {c.page_verified ? ` (p.${c.page_number})` : ''}
                      </Link>
                    ))}
                  </div>
                )}

                {/* Expanded Editor + Preview */}
                {isEditing && (
                  <div className="pt-3 border-t border-rule/70 space-y-4">
                    <div>
                      <label className="block font-type text-[0.66rem] uppercase text-paper-dim mb-1">
                        Question Text
                      </label>
                      <input
                        type="text"
                        value={editQuestion}
                        onChange={(e) => setEditQuestion(e.target.value)}
                        className="w-full bg-ink border border-rule rounded px-3 py-2 text-sm text-text"
                      />
                    </div>

                    <div>
                      <div className="flex items-center justify-between mb-1">
                        <label className="font-type text-[0.66rem] uppercase text-paper-dim">
                          Formatted Answer (Markdown supported)
                        </label>
                        <div className="flex gap-1.5">
                          <button
                            type="button"
                            onClick={() => setPreviewMode(false)}
                            className={`px-2.5 py-1 rounded text-[0.64rem] font-type uppercase border cursor-pointer ${
                              !previewMode
                                ? 'bg-stamp border-stamp text-white'
                                : 'bg-ink border-rule text-text-dim'
                            }`}
                          >
                            Edit
                          </button>
                          <button
                            type="button"
                            onClick={() => setPreviewMode(true)}
                            className={`px-2.5 py-1 rounded text-[0.64rem] font-type uppercase border cursor-pointer ${
                              previewMode
                                ? 'bg-stamp border-stamp text-white'
                                : 'bg-ink border-rule text-text-dim'
                            }`}
                          >
                            Preview
                          </button>
                        </div>
                      </div>

                      {previewMode ? (
                        <div className="bg-ink border border-rule rounded p-4 min-h-[160px] text-sm text-text">
                          {editAnswer.trim() ? (
                            <SafeMarkdown content={editAnswer} />
                          ) : (
                            <p className="text-text-dim italic">No answer text yet. Click &ldquo;Generate Draft&rdquo; or write one.</p>
                          )}
                        </div>
                      ) : (
                        <textarea
                          rows={8}
                          value={editAnswer}
                          onChange={(e) => setEditAnswer(e.target.value)}
                          placeholder="Write or generate a formatted answer…"
                          className="w-full bg-ink border border-rule rounded p-3.5 font-mono text-xs text-text leading-relaxed focus:border-stamp focus:outline-none"
                        />
                      )}
                    </div>

                    <div className="flex flex-wrap items-center justify-end gap-2">
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => handleSave(preset, 'draft')}
                        className="px-3.5 py-2 text-xs font-type uppercase border border-rule rounded text-paper-dim hover:text-text cursor-pointer"
                      >
                        Save Draft
                      </button>
                      <button
                        type="button"
                        disabled={isBusy || !editAnswer.trim()}
                        onClick={() => handleSave(preset, 'approved')}
                        className="px-4 py-2 text-xs font-type uppercase bg-emerald-700 hover:bg-emerald-600 text-white rounded disabled:opacity-40 cursor-pointer"
                      >
                        Approve &amp; Show to Readers
                      </button>
                    </div>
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
