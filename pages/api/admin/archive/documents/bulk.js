import { requireAdmin } from '../../../../../lib/ask-fred/auth.js';
import {
  appendAuditLog,
  createProcessingJob,
  deleteDocumentRecord,
  getDocumentById,
  updateDocumentRecord,
} from '../../../../../lib/ask-fred/db.js';
import { executeProcessingJob, saveDocumentReview } from '../../../../../lib/ask-fred/pipeline.js';
import { purgeDocumentStorage } from '../../../../../lib/ask-fred/storage.js';

export const maxDuration = 300;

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
      } else if (action === 'reprocess') {
        const job = await createProcessingJob({
          document_id: docId,
          idempotency_key: `bulk-reprocess:${docId}:${Date.now()}`,
          job_type: 'full_ingest',
          status: 'queued',
          payload: { forceReprocess: true, requestedBy: session.email },
        });
        const outcome = await executeProcessingJob(job.id);
        results.push({
          id: docId,
          ok: outcome.ok !== false,
          error: outcome.error || null,
        });
      } else if (action === 'delete_duplicates') {
        const existing = await getDocumentById(docId);
        if (!existing?.document) {
          results.push({ id: docId, ok: false, error: 'Document not found.' });
        } else if (!existing.document.is_duplicate) {
          results.push({ id: docId, ok: false, error: 'Skipped: not a duplicate row.' });
        } else {
          const storage = await purgeDocumentStorage({
            documentId: docId,
            storagePrefix: existing.document.storage_prefix,
          });
          await deleteDocumentRecord(docId);
          results.push({ id: docId, ok: true, storageDeleted: storage.totalDeleted });
        }
      } else if (action === 'delete_unpublished') {
        const existing = await getDocumentById(docId);
        if (!existing?.document) {
          results.push({ id: docId, ok: false, error: 'Document not found.' });
        } else if (existing.document.publication_status === 'published') {
          results.push({ id: docId, ok: false, error: 'Skipped: unpublish before deleting.' });
        } else {
          const storage = await purgeDocumentStorage({
            documentId: docId,
            storagePrefix: existing.document.storage_prefix,
          });
          await deleteDocumentRecord(docId);
          results.push({ id: docId, ok: true, storageDeleted: storage.totalDeleted });
        }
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
