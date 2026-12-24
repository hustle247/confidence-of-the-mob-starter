import { requireAdmin } from '../../../../../lib/ask-fred/auth.js';
import {
  indexDocument,
  rebuildEntireSearchIndex,
  removeDocumentFromIndex,
} from '../../../../../lib/ask-fred/file-search.js';

export const maxDuration = 300;

export default async function handler(req, res) {
  const session = requireAdmin(req, res);
  if (!session) return;

  if (req.method !== 'POST') {
    res.setHeader('Allow', ['POST']);
    return res.status(405).json({ error: 'Method Not Allowed' });
  }

  try {
    const { action, documentId } = req.body || {};

    if (action === 'rebuild_all') {
      const result = await rebuildEntireSearchIndex({ actorEmail: session.email });
      return res.status(200).json(result);
    }

    if (action === 'index_document' && documentId) {
      const result = await indexDocument(documentId, { actorEmail: session.email });
      return res.status(result.ok ? 200 : 400).json(result);
    }

    if (action === 'remove_document' && documentId) {
      const result = await removeDocumentFromIndex(documentId, { actorEmail: session.email });
      return res.status(200).json(result);
    }

    return res.status(400).json({
      error: 'Specify action: "rebuild_all", "index_document" (with documentId), or "remove_document" (with documentId).',
    });
  } catch (err) {
    console.error('[Admin Index Sync Error]', err);
    return res.status(400).json({ error: err.message || 'Index synchronization failed.' });
  }
}
