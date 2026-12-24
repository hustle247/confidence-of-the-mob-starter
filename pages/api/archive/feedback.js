import { getAskFredConfig } from '../../../lib/ask-fred/config.js';
import { appendUserFeedback } from '../../../lib/ask-fred/db.js';
import { hashVisitorIdentifier } from '../../../lib/ask-fred/usage.js';

const VALID_RATINGS = new Set(['helpful', 'unhelpful', 'inaccurate', 'missing_citation']);

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', ['POST']);
    return res.status(405).json({ error: 'Method Not Allowed' });
  }

  const { rating, comment = '', question = '', messageId = null } = req.body || {};
  if (!VALID_RATINGS.has(rating)) {
    return res.status(400).json({ error: 'Invalid feedback rating.' });
  }

  try {
    const config = getAskFredConfig();
    const ip = String(req.headers?.['x-forwarded-for'] || req.socket?.remoteAddress || 'anon').split(',')[0];
    const saved = await appendUserFeedback(
      {
        rating,
        comment,
        question,
        message_id: messageId,
        visitor_hash: hashVisitorIdentifier(ip),
      },
      config
    );

    return res.status(201).json({ ok: true, id: saved.id });
  } catch (err) {
    console.error('[Archive Feedback Error]', err);
    return res.status(500).json({ error: 'Failed to record feedback.' });
  }
}
