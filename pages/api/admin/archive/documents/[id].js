import { requireAdmin } from '../../../../../lib/ask-fred/auth.js';
import { getDocumentById } from '../../../../../lib/ask-fred/db.js';
import { saveDocumentReview } from '../../../../../lib/ask-fred/pipeline.js';
import { createSignedReadUrl } from '../../../../../lib/ask-fred/storage.js';

export default async function handler(req, res) {
  const session = requireAdmin(req, res);
  if (!session) return;

  const { id } = req.query;
  if (!id || typeof id !== 'string') {
    return res.status(400).json({ error: 'Document ID is required.' });
  }

  try {
    if (req.method === 'GET') {
      const detail = await getDocumentById(id);
      if (!detail) {
        return res.status(404).json({ error: 'Document not found.' });
      }

      const originalPreviewUrl = await createSignedReadUrl({
        objectPath: detail.document.original_storage_path,
        visibility: 'private',
        expiresInSeconds: 600,
      });

      const pagesWithSignedUrls = await Promise.all(
        detail.pages.map(async (page) => ({
          ...page,
          signed_image_url: page.storage_image_path
            ? await createSignedReadUrl({
                objectPath: page.storage_image_path,
                visibility: 'private',
                expiresInSeconds: 600,
              })
            : null,
        }))
      );

      return res.status(200).json({
        document: detail.document,
        originalPreviewUrl,
        pages: pagesWithSignedUrls,
        jobs: detail.jobs,
        events: detail.events,
        versions: detail.versions,
      });
    }

    if (req.method === 'PATCH') {
      const { metadataPatch, pageUpdates, redactionRules, action } = req.body || {};
      const allowedActions = [
        'save_draft',
        'approve_publish',
        'approve_private',
        'reject',
        'unpublish',
      ];
      const safeAction = allowedActions.includes(action) ? action : 'save_draft';

      const result = await saveDocumentReview({
        documentId: id,
        actorEmail: session.email,
        metadataPatch: metadataPatch || {},
        pageUpdates: Array.isArray(pageUpdates) ? pageUpdates : [],
        redactionRules: Array.isArray(redactionRules) ? redactionRules : [],
        action: safeAction,
      });

      return res.status(200).json(result);
    }

    res.setHeader('Allow', ['GET', 'PATCH']);
    return res.status(405).json({ error: 'Method Not Allowed' });
  } catch (err) {
    console.error('[Admin Document Detail Error]', err);
    return res.status(400).json({ error: err.message || 'Document operation failed.' });
  }
}
