import { requireAdmin } from '../../../../lib/ask-fred/auth.js';
import { listRecentResearchLogs } from '../../../../lib/ask-fred/db.js';

export default async function handler(req, res) {
  const session = requireAdmin(req, res);
  if (!session) return;

  if (req.method !== 'GET') {
    res.setHeader('Allow', ['GET']);
    return res.status(405).json({ error: 'Method Not Allowed' });
  }

  try {
    const limit = Math.min(Math.max(Number(req.query.limit) || 50, 1), 200);
    const search = String(req.query.q || '').trim();
    const onlyInsufficient = req.query.insufficient === 'true';

    const data = await listRecentResearchLogs({ limit, search, onlyInsufficient });
    return res.status(200).json(data);
  } catch (err) {
    console.error('[Admin Conversations Log Error]', err);
    return res.status(500).json({ error: 'Failed to load Ask Fred question logs.' });
  }
}
