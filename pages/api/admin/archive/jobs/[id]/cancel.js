import { requireAdmin } from '../../../../../../lib/ask-fred/auth';
import {
  appendAuditLog,
  appendProcessingEvent,
  getProcessingJobById,
  updateProcessingJob,
} from '../../../../../../lib/ask-fred/db';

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

    if (job.status === 'succeeded') {
      return res.status(400).json({ error: 'Completed jobs cannot be cancelled.' });
    }

    const updated = await updateProcessingJob(id, {
      status: 'cancelled',
      current_stage: 'cancelled',
      completed_at: new Date().toISOString(),
    });

    await appendProcessingEvent({
      job_id: id,
      document_id: job.document_id,
      stage: 'cancelled',
      level: 'warn',
      message: `Job cancelled by ${session.email}.`,
    });

    await appendAuditLog({
      actor_email: session.email,
      action: 'job.cancel',
      resource_type: 'processing_job',
      resource_id: id,
      details: { document_id: job.document_id },
    });

    return res.status(200).json({ ok: true, job: updated });
  } catch (err) {
    console.error('[Admin Job Cancel Error]', err);
    return res.status(500).json({ error: err.message || 'Failed to cancel job.' });
  }
}
