import { getAdminSessionFromRequest } from '../../../lib/ask-fred/auth.js';
import { getAskFredConfig } from '../../../lib/ask-fred/config.js';
import { listCollections } from '../../../lib/ask-fred/db.js';
import { searchTheBox } from '../../../lib/ask-fred/search-box.js';

export default async function handler(req, res) {
  if (req.method !== 'GET' && req.method !== 'POST') {
    res.setHeader('Allow', ['GET', 'POST']);
    return res.status(405).json({ error: 'Method Not Allowed' });
  }

  const config = getAskFredConfig();
  const adminSession = getAdminSessionFromRequest(req, config);
  const isAdmin = Boolean(adminSession);

  if (!config.features.publicPreviewEnabled && !isAdmin) {
    return res.status(403).json({
      error: 'Search the Box is currently in private preview.',
      previewLocked: true,
    });
  }

  try {
    const params = req.method === 'POST' ? req.body || {} : req.query || {};
    const searchResult = await searchTheBox(
      {
        q: String(params.q || ''),
        documentType: params.documentType || null,
        sourceClassification: params.sourceClassification || null,
        collectionId: params.collectionId || null,
        dateFrom: params.dateFrom || null,
        dateTo: params.dateTo || null,
        fuzzy: params.fuzzy === true || params.fuzzy === 'true',
        sort: ['relevance', 'date_asc', 'date_desc'].includes(params.sort)
          ? params.sort
          : 'relevance',
        limit: Number(params.limit) || 50,
        offset: Number(params.offset) || 0,
        allowSynthetic: config.providerMode === 'mock',
      },
      config
    );

    const allCollections = await listCollections(config);
    const visibleCollections = allCollections.filter(
      (c) => c.is_public || config.providerMode === 'mock'
    );

    res.setHeader('Cache-Control', 'no-store');
    return res.status(200).json({
      ...searchResult,
      collections: visibleCollections.map((c) => ({ id: c.id, name: c.name, slug: c.slug })),
    });
  } catch (err) {
    console.error('[Search the Box API Error]', err);
    return res.status(500).json({ error: 'Archive search failed. Please try again.' });
  }
}
