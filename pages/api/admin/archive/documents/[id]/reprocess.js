import { requireAdmin } from '../../../../../../lib/ask-fred/auth';
import {
  appendAuditLog,
  createProcessingJob,
  getDocumentById,
} from '../../../../../../lib/ask-fred/db';
import { executeProcessingJob } from '../../../../../../lib/ask-fred/pipeline.js';

export const maxDuration = 300;

export default async function handler(req, res) {
  const session = requireAdmin(req, res);
  if (!session) return;

  if (req.method !== 'POST') {
    res.setHeader('Allow', ['POST']);
    return res.status(405).json({ error: 'Method Not Allowed' });
  }

  const { id } = req.query;
  try {
    const existing = await getDocumentById(id);
    if (!existing) {
      return res.status(404).json({ error: 'Document not found.' });
    }

    const job = await createProcessingJob({
      document_id: id,
      idempotency_key: `reprocess:${id}:${Date.now()}`,
      job_type: 'full_ingest',
      status: 'queued',
      payload: { forceReprocess: true, requestedBy: session.email },
    });

    await appendAuditLog({
      actor_email: session.email,
      action: 'document.reprocess',
      resource_type: 'document',
      resource_id: id,
      details: { job_id: job.id },
    });

    const result = await executeProcessingJob(job.id);
    return res.status(200).json({ job: result.job || job, result });
  } catch (err) {
    console.error('[Admin Reprocess Error]', err);
    return res.status(500).json({ error: err.message || 'Failed to reprocess document.' });
  }
}
