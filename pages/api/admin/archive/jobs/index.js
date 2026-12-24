import { requireAdmin } from '../../../../../lib/ask-fred/auth';
import { listProcessingJobs } from '../../../../../lib/ask-fred/db';

export default async function handler(req, res) {
  const session = requireAdmin(req, res);
  if (!session) return;

  if (req.method !== 'GET') {
    res.setHeader('Allow', ['GET']);
    return res.status(405).json({ error: 'Method Not Allowed' });
  }

  try {
    const jobs = await listProcessingJobs(100);
    return res.status(200).json({ jobs });
  } catch (err) {
    console.error('[Admin Jobs List Error]', err);
    return res.status(500).json({ error: 'Failed to load processing jobs.' });
  }
}
