import { requireAdmin } from '../../../../../lib/ask-fred/auth.js';
import {
  createProcessingJob,
  getDocumentById,
} from '../../../../../lib/ask-fred/db.js';
import { executeProcessingJob } from '../../../../../lib/ask-fred/pipeline.js';

export const maxDuration = 300;

export default async function handler(req, res) {
  const session = requireAdmin(req, res);
  if (!session) return;

  if (req.method !== 'POST') {
    res.setHeader('Allow', ['POST']);
    return res.status(405).json({ error: 'Method Not Allowed' });
  }

  try {
    const { documentId, manualCategory } = req.body || {};
    if (!documentId) {
      return res.status(400).json({ error: 'documentId is required.' });
    }

    const existing = await getDocumentById(documentId);
    if (!existing || !existing.document) {
      return res.status(404).json({ error: 'Document record not found.' });
    }

    const job = await createProcessingJob({
      document_id: documentId,
      idempotency_key: `full_ingest:${documentId}:v1`,
      job_type: 'full_ingest',
      status: 'queued',
      payload: {
        manualCategory: manualCategory || null,
        uploadedBy: session.email,
      },
    });

    // Execute durable pipeline immediately (for large production PDFs, Cloud Run Jobs can claim queued jobs)
    const outcome = await executeProcessingJob(job.id);
    const refreshed = await getDocumentById(documentId);

    return res.status(200).json({
      ok: outcome.ok !== false,
      duplicate: Boolean(outcome.duplicate),
      error: outcome.error || null,
      document: refreshed?.document || existing.document,
      job: outcome.job || job,
    });
  } catch (err) {
    console.error('[Upload Complete Error]', err);
    return res.status(500).json({ error: err.message || 'Failed to process uploaded document.' });
  }
}
