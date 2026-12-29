import { getAskFredConfig } from '../../../lib/ask-fred/config.js';
import { archiveUserConversation, listUserConversations } from '../../../lib/ask-fred/db.js';
import { getReaderSessionFromRequest } from '../../../lib/ask-fred/reader-auth.js';
import { hashVisitorIdentifier } from '../../../lib/ask-fred/usage.js';

export default async function handler(req, res) {
  const config = getAskFredConfig();
  const session = getReaderSessionFromRequest(req, config);

  if (!session || !session.email) {
    return res.status(401).json({ error: 'Sign in to view your saved conversations.' });
  }

  const visitorHash = hashVisitorIdentifier(session.email);

  try {
    if (req.method === 'GET') {
      const limit = Math.min(Math.max(Number(req.query.limit) || 20, 1), 50);
      const conversations = await listUserConversations(
        { userEmail: session.email, visitorHash, limit },
        config
      );
      res.setHeader('Cache-Control', 'no-store');
      return res.status(200).json({ conversations });
    }

    if (req.method === 'DELETE') {
      const id = String(req.query.id || req.body?.id || '').trim();
      if (!id) return res.status(400).json({ error: 'Conversation ID is required.' });
      const ok = await archiveUserConversation(
        { conversationId: id, userEmail: session.email, visitorHash },
        config
      );
      if (!ok) {
        return res.status(404).json({ error: 'Conversation not found.' });
      }
      return res.status(200).json({ ok: true });
    }

    res.setHeader('Allow', ['GET', 'DELETE']);
    return res.status(405).json({ error: 'Method Not Allowed' });
  } catch (err) {
    console.error('[Reader Conversations API Error]', err);
    return res.status(500).json({ error: 'Failed to load saved conversations.' });
  }
}
