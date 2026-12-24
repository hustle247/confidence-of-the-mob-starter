import { requireAdmin } from '../../../../../lib/ask-fred/auth.js';
import { getSearchIndexStatus } from '../../../../../lib/ask-fred/file-search.js';
import { getUsageSummary } from '../../../../../lib/ask-fred/usage.js';

export default async function handler(req, res) {
  const session = requireAdmin(req, res);
  if (!session) return;

  if (req.method !== 'GET') {
    res.setHeader('Allow', ['GET']);
    return res.status(405).json({ error: 'Method Not Allowed' });
  }

  try {
    const [indexStatus, usage] = await Promise.all([
      getSearchIndexStatus(),
      getUsageSummary(),
    ]);
    return res.status(200).json({ indexStatus, usage });
  } catch (err) {
    console.error('[Admin Index Status Error]', err);
    return res.status(500).json({ error: 'Failed to load search index and usage status.' });
  }
}
