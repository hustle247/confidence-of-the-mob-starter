import { requireAdmin } from '../../../../lib/ask-fred/auth.js';
import { getAskFredConfig } from '../../../../lib/ask-fred/config.js';
import { updatePresetQuestionRecord } from '../../../../lib/ask-fred/db.js';
import {
  ensureDefaultPresetQuestions,
  generatePresetDraft,
  removePresetQuestion,
  savePresetQuestion,
} from '../../../../lib/ask-fred/presets.js';

export const maxDuration = 60;

export default async function handler(req, res) {
  const session = requireAdmin(req, res);
  if (!session) return;

  const config = getAskFredConfig();

  try {
    if (req.method === 'GET') {
      const presets = await ensureDefaultPresetQuestions(config);
      return res.status(200).json({ presets });
    }

    if (req.method === 'POST') {
      const { action = 'create', id, orderedIds, ...fields } = req.body || {};

      if (action === 'generate_draft') {
        if (!id) return res.status(400).json({ error: 'Preset ID is required.' });
        const preset = await generatePresetDraft(id, {
          actorEmail: session.email,
          allowSynthetic: config.providerMode === 'mock',
          config,
        });
        return res.status(200).json({ ok: true, preset });
      }

      if (action === 'reorder') {
        if (!Array.isArray(orderedIds) || orderedIds.length === 0) {
          return res.status(400).json({ error: 'orderedIds array is required.' });
        }
        for (let i = 0; i < orderedIds.length; i += 1) {
          await updatePresetQuestionRecord(
            orderedIds[i],
            { display_order: i + 1, last_updated_by: session.email },
            config
          );
        }
        const presets = await ensureDefaultPresetQuestions(config);
        return res.status(200).json({ ok: true, presets });
      }

      const preset = await savePresetQuestion(null, fields, {
        actorEmail: session.email,
        config,
      });
      return res.status(201).json({ ok: true, preset });
    }

    if (req.method === 'PATCH') {
      const { id, ...patch } = req.body || {};
      if (!id) return res.status(400).json({ error: 'Preset ID is required.' });
      const preset = await savePresetQuestion(id, patch, {
        actorEmail: session.email,
        config,
      });
      return res.status(200).json({ ok: true, preset });
    }

    if (req.method === 'DELETE') {
      const id = req.query.id || req.body?.id;
      if (!id) return res.status(400).json({ error: 'Preset ID is required.' });
      await removePresetQuestion(id, config);
      return res.status(200).json({ ok: true });
    }

    res.setHeader('Allow', ['GET', 'POST', 'PATCH', 'DELETE']);
    return res.status(405).json({ error: 'Method Not Allowed' });
  } catch (err) {
    console.error('[Admin Presets API Error]', err);
    return res.status(400).json({ error: err.message || 'Preset operation failed.' });
  }
}
