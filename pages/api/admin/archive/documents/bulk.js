import { requireAdmin } from '../../../../../lib/ask-fred/auth';
import { appendAuditLog, updateDocumentRecord } from '../../../../../lib/ask-fred/db';
import { saveDocumentReview } from '../../../../../lib/ask-fred/pipeline';

export default async function handler(req, res) {
  const session = requireAdmin(req, res);
  if (!session) return;

  if (req.method !== 'POST') {
    res.setHeader('Allow', ['POST']);
    return res.status(405).json({ error: 'Method Not Allowed' });
  }

  const { documentIds, action, collectionId } = req.body || {};
  if (!Array.isArray(documentIds) || documentIds.length === 0) {
    return res.status(400).json({ error: 'Select at least one document.' });
  }

  const results = [];
  for (const docId of documentIds) {
    try {
      if (action === 'approve_publish') {
        await saveDocumentReview({
          documentId: docId,
          actorEmail: session.email,
          action: 'approve_publish',
        });
        results.push({ id: docId, ok: true });
      } else if (action === 'set_private') {
        await saveDocumentReview({
          documentId: docId,
          actorEmail: session.email,
          action: 'unpublish',
        });
        results.push({ id: docId, ok: true });
      } else if (action === 'assign_collection') {
        await updateDocumentRecord(docId, { collection_id: collectionId || null });
        results.push({ id: docId, ok: true });
      } else {
        results.push({ id: docId, ok: false, error: `Unsupported bulk action: ${action}` });
      }
    } catch (err) {
      results.push({ id: docId, ok: false, error: err.message });
    }
  }

  await appendAuditLog({
    actor_email: session.email,
    action: `documents.bulk_${action}`,
    resource_type: 'document',
    details: { count: documentIds.length, succeeded: results.filter((r) => r.ok).length },
  });

  return res.status(200).json({ results });
}
