import crypto from 'crypto';
import { getAskFredConfig } from './config.js';
import {
  createPresetQuestionRecord,
  deletePresetQuestionRecord,
  getPresetQuestionById,
  listApprovedPublishedCorpus,
  listPresetQuestions,
  updatePresetQuestionRecord,
} from './db.js';
import { askFredResearch } from './retrieval.js';

export const DEFAULT_PRESET_QUESTIONS = [
  'Who was Fred G. Pastore?',
  'What do the records say about East Boston?',
  'What happened on October 30, 1959?',
  'Which documents mention Maverick Square?',
  'What connections exist between people in the archive?',
  'Which accounts contradict one another?',
];

/**
 * Normalizes a question for exact-intent preset matching (ignores case, punctuation, and extra spaces).
 */
export function normalizePresetQuestion(question = '') {
  return String(question || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractCitedDocumentIds(citations = []) {
  return Array.from(
    new Set(
      (citations || [])
        .map((c) => c?.document_id)
        .filter((id) => typeof id === 'string' && id.trim().length > 0)
    )
  );
}

/**
 * Ensures the 6 default Example Research Questions exist as drafts if the table is empty.
 */
export async function ensureDefaultPresetQuestions(config = getAskFredConfig()) {
  const existing = await listPresetQuestions(config);
  if (existing.length > 0) return existing;

  const created = [];
  for (let i = 0; i < DEFAULT_PRESET_QUESTIONS.length; i += 1) {
    const q = DEFAULT_PRESET_QUESTIONS[i];
    const row = await createPresetQuestionRecord(
      {
        id: crypto.randomUUID(),
        question: q,
        normalized_question: normalizePresetQuestion(q),
        answer: '',
        citations: [],
        cited_document_ids: [],
        suggested_follow_ups: [],
        status: 'draft',
        is_enabled: true,
        display_order: i + 1,
      },
      config
    );
    created.push(row);
  }
  return created;
}

/**
 * Returns ONLY approved, enabled presets with a non-empty answer whose cited documents
 * are ALL still approved, published, and public.
 * If any cited document was unpublished, that preset is immediately hidden from readers.
 */
export async function listPublicApprovedPresets(
  { allowSynthetic = false, preloadedPresets = null, preloadedCorpus = null } = {},
  config = getAskFredConfig()
) {
  const [presets, corpus] = await Promise.all([
    preloadedPresets ? Promise.resolve(preloadedPresets) : listPresetQuestions(config),
    preloadedCorpus ? Promise.resolve(preloadedCorpus) : listApprovedPublishedCorpus({ allowSynthetic }, config),
  ]);

  const publishedDocIds = new Set(corpus.map((c) => c.document.id));

  return presets
    .filter((p) => {
      if (p.status !== 'approved' || !p.is_enabled) return false;
      if (!String(p.answer || '').trim()) return false;
      const citedIds = Array.isArray(p.cited_document_ids)
        ? p.cited_document_ids
        : extractCitedDocumentIds(p.citations);
      if (citedIds.some((docId) => !publishedDocIds.has(docId))) {
        return false;
      }
      return true;
    })
    .sort((a, b) => (a.display_order || 0) - (b.display_order || 0));
}

/**
 * Matches a reader's clicked or typed question against approved, enabled public presets
 * (ignoring case and punctuation). Returns the preset or null.
 */
export async function findMatchingApprovedPreset(
  rawQuestion,
  { allowSynthetic = false, preloadedPresets = null, preloadedCorpus = null } = {},
  config = getAskFredConfig()
) {
  const norm = normalizePresetQuestion(rawQuestion);
  if (!norm) return null;
  const publicPresets = await listPublicApprovedPresets(
    { allowSynthetic, preloadedPresets, preloadedCorpus },
    config
  );
  return (
    publicPresets.find(
      (p) => (p.normalized_question || normalizePresetQuestion(p.question)) === norm
    ) || null
  );
}

/**
 * Marks affected approved presets as 'needs_refresh' when a document is published,
 * modified, or unpublished. Never auto-regenerates.
 * - If a cited document is unpublished: marks that preset 'needs_refresh' immediately
 *   (which also immediately hides it from readers).
 * - If a document is published/updated: marks any approved preset citing it (or archive-wide
 *   presets with no specific document citations) as 'needs_refresh'.
 */
export async function markPresetsStaleForDocument(
  documentId,
  { action = 'updated' } = {},
  config = getAskFredConfig()
) {
  let presets = [];
  try {
    presets = await listPresetQuestions(config);
  } catch {
    return { markedCount: 0 };
  }

  let markedCount = 0;
  for (const preset of presets) {
    if (preset.status !== 'approved') continue;
    const citedIds = Array.isArray(preset.cited_document_ids)
      ? preset.cited_document_ids
      : extractCitedDocumentIds(preset.citations);

    const citesThisDoc = Boolean(documentId && citedIds.includes(documentId));
    const isArchiveWidePublish = action === 'published' && citedIds.length === 0;

    if (citesThisDoc || isArchiveWidePublish) {
      await updatePresetQuestionRecord(
        preset.id,
        {
          status: 'needs_refresh',
          last_updated_by: `system:${action}`,
        },
        config
      );
      markedCount += 1;
    }
  }

  return { markedCount };
}

/**
 * Generates an AI draft answer + verified citations for a preset question (admin only).
 * Always saves with status = 'draft' so the admin can review, edit, preview, and approve.
 */
export async function generatePresetDraft(
  presetId,
  { actorEmail = 'admin', allowSynthetic = false, config = getAskFredConfig() } = {}
) {
  const preset = await getPresetQuestionById(presetId, config);
  if (!preset) throw new Error('Preset question not found.');

  const result = await askFredResearch({
    question: preset.question,
    history: [],
    advancedMode: false,
    visitorId: actorEmail,
    isAdmin: true,
    allowSynthetic: allowSynthetic || config.providerMode === 'mock',
    config,
  });

  if (!result.ok) {
    throw new Error(result.error || 'Failed to generate draft answer.');
  }

  const citedIds = extractCitedDocumentIds(result.citations);
  const firstCite = result.citations?.[0];
  const suggestedFollowUps =
    firstCite?.document_title
      ? [
          `What else is documented in "${firstCite.document_title}"?`,
          firstCite.document_date_raw
            ? `What other records mention events around ${firstCite.document_date_raw}?`
            : 'Are there any conflicting accounts in these records?',
        ]
      : ['Which approved documents are currently available in the archive?'];

  return updatePresetQuestionRecord(
    preset.id,
    {
      answer: result.answer || '',
      citations: result.citations || [],
      cited_document_ids: citedIds,
      suggested_follow_ups: suggestedFollowUps,
      status: 'draft',
      last_updated_by: actorEmail,
    },
    config
  );
}

export async function savePresetQuestion(
  presetId,
  patch,
  { actorEmail = 'admin', config = getAskFredConfig() } = {}
) {
  const existing = presetId ? await getPresetQuestionById(presetId, config) : null;

  const nextQuestion =
    patch.question !== undefined ? String(patch.question || '').trim() : existing?.question || '';
  if (!nextQuestion) throw new Error('Question text is required.');

  const nextAnswer =
    patch.answer !== undefined ? String(patch.answer || '') : existing?.answer || '';
  const nextCitations =
    Array.isArray(patch.citations) ? patch.citations : existing?.citations || [];
  const nextCitedIds = extractCitedDocumentIds(nextCitations);
  const nextFollowUps = Array.isArray(patch.suggested_follow_ups)
    ? patch.suggested_follow_ups.filter(Boolean)
    : existing?.suggested_follow_ups || [];

  let nextStatus = patch.status || existing?.status || 'draft';
  if (!['draft', 'approved', 'needs_refresh'].includes(nextStatus)) {
    nextStatus = 'draft';
  }
  if (nextStatus === 'approved' && !nextAnswer.trim()) {
    throw new Error('Cannot approve a preset question with an empty answer.');
  }

  const now = new Date().toISOString();
  const body = {
    question: nextQuestion,
    normalized_question: normalizePresetQuestion(nextQuestion),
    answer: nextAnswer,
    citations: nextCitations,
    cited_document_ids: nextCitedIds,
    suggested_follow_ups: nextFollowUps,
    status: nextStatus,
    is_enabled: patch.is_enabled !== undefined ? Boolean(patch.is_enabled) : existing?.is_enabled ?? true,
    display_order:
      patch.display_order !== undefined
        ? Number(patch.display_order)
        : existing?.display_order ?? 100,
    last_updated_by: actorEmail,
    ...(nextStatus === 'approved'
      ? { approved_at: now, approved_by: actorEmail }
      : {}),
  };

  if (existing) {
    return updatePresetQuestionRecord(existing.id, body, config);
  }
  return createPresetQuestionRecord({ id: crypto.randomUUID(), ...body }, config);
}

export async function removePresetQuestion(presetId, config = getAskFredConfig()) {
  return deletePresetQuestionRecord(presetId, config);
}
