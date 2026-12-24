import { requireAdmin } from '../../../../../../lib/ask-fred/auth';
import {
  appendAuditLog,
  getProcessingJobById,
  updateProcessingJob,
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
    const job = await getProcessingJobById(id);
    if (!job) {
      return res.status(404).json({ error: 'Processing job not found.' });
    }

    await updateProcessingJob(id, {
      status: 'queued',
      attempt_count: 0,
      last_error: null,
      next_retry_at: null,
      payload: { ...(job.payload || {}), forceReprocess: true },
    });

    await appendAuditLog({
      actor_email: session.email,
      action: 'job.retry',
      resource_type: 'processing_job',
      resource_id: id,
      details: { document_id: job.document_id },
    });

    const outcome = await executeProcessingJob(id);
    return res.status(200).json({ ok: outcome.ok !== false, job: outcome.job, error: outcome.error || null });
  } catch (err) {
    console.error('[Admin Job Retry Error]', err);
    return res.status(500).json({ error: err.message || 'Retry failed.' });
  }
}
