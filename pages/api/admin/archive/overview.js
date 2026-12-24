import { requireAdmin } from '../../../../lib/ask-fred/auth.js';
import { getDashboardOverview } from '../../../../lib/ask-fred/db.js';

export default async function handler(req, res) {
  const session = requireAdmin(req, res);
  if (!session) return;

  if (req.method !== 'GET') {
    res.setHeader('Allow', ['GET']);
    return res.status(405).json({ error: 'Method Not Allowed' });
  }

  try {
    const overview = await getDashboardOverview();
    return res.status(200).json(overview);
  } catch (err) {
    console.error('[Admin Overview Error]', err);
    return res.status(500).json({ error: 'Failed to load archive overview.' });
  }
}
