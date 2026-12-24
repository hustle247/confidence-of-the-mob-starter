import { requireAdmin } from '../../../../../lib/ask-fred/auth.js';
import { askFredResearch } from '../../../../../lib/ask-fred/retrieval.js';
import { searchTheBox } from '../../../../../lib/ask-fred/search-box.js';

export default async function handler(req, res) {
  const session = requireAdmin(req, res);
  if (!session) return;

  if (req.method !== 'POST') {
    res.setHeader('Allow', ['POST']);
    return res.status(405).json({ error: 'Method Not Allowed' });
  }

  try {
    const { mode = 'ask_fred', question = '', fuzzy = false, advancedMode = false } = req.body || {};

    if (mode === 'search_box') {
      const result = await searchTheBox({
        q: question,
        fuzzy: Boolean(fuzzy),
        allowSynthetic: true,
      });
      return res.status(200).json({ mode: 'search_box', ...result });
    }

    const result = await askFredResearch({
      question,
      advancedMode: Boolean(advancedMode),
      visitorId: session.email,
      isAdmin: true,
      allowSynthetic: true,
    });

    return res.status(result.ok ? 200 : result.statusCode || 400).json({
      mode: 'ask_fred',
      ...result,
    });
  } catch (err) {
    console.error('[Admin Retrieval Test Error]', err);
    return res.status(500).json({ error: err.message || 'Retrieval test failed.' });
  }
}
