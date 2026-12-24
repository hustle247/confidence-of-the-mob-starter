import { requireAdmin } from '../../../../../lib/ask-fred/auth.js';
import { listDocuments } from '../../../../../lib/ask-fred/db.js';

export default async function handler(req, res) {
  const session = requireAdmin(req, res);
  if (!session) return;

  if (req.method !== 'GET') {
    res.setHeader('Allow', ['GET']);
    return res.status(405).json({ error: 'Method Not Allowed' });
  }

  try {
    const {
      publicationStatus,
      reviewStatus,
      ocrStatus,
      documentType,
      collectionId,
      duplicatesOnly,
      q,
    } = req.query;

    const documents = await listDocuments({
      publicationStatus: publicationStatus || undefined,
      reviewStatus: reviewStatus || undefined,
      ocrStatus: ocrStatus || undefined,
      documentType: documentType || undefined,
      collectionId: collectionId || undefined,
      duplicatesOnly: duplicatesOnly === 'true',
      q: q || undefined,
    });

    return res.status(200).json({ documents });
  } catch (err) {
    console.error('[Admin Documents List Error]', err);
    return res.status(500).json({ error: 'Failed to list documents.' });
  }
}
