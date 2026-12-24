import { requireAdmin } from '../../../../../lib/ask-fred/auth';
import { appendAuditLog, createCollection, listCollections } from '../../../../../lib/ask-fred/db';

export default async function handler(req, res) {
  const session = requireAdmin(req, res);
  if (!session) return;

  try {
    if (req.method === 'GET') {
      const collections = await listCollections();
      return res.status(200).json({ collections });
    }

    if (req.method === 'POST') {
      const { name, description, is_public } = req.body || {};
      if (!name || String(name).trim().length < 2) {
        return res.status(400).json({ error: 'Collection name must be at least 2 characters.' });
      }
      const collection = await createCollection({
        name: String(name).trim(),
        description: String(description || '').trim(),
        isPublic: Boolean(is_public),
      });
      await appendAuditLog({
        actor_email: session.email,
        action: 'collection.create',
        resource_type: 'collection',
        resource_id: collection.id,
        details: { name: collection.name },
      });
      return res.status(201).json({ collection });
    }

    res.setHeader('Allow', ['GET', 'POST']);
    return res.status(405).json({ error: 'Method Not Allowed' });
  } catch (err) {
    console.error('[Admin Collections Error]', err);
    return res.status(500).json({ error: 'Failed to manage collections.' });
  }
}
