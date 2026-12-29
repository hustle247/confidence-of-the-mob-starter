import { getAdminSessionFromRequest } from '../../../lib/ask-fred/auth.js';
import { getAskFredConfig } from '../../../lib/ask-fred/config.js';
import { appendUsageEvent, getReaderEntitlementByEmail, listCollections } from '../../../lib/ask-fred/db.js';
import { getReaderSessionFromRequest } from '../../../lib/ask-fred/reader-auth.js';
import { searchTheBox } from '../../../lib/ask-fred/search-box.js';
import { hashVisitorIdentifier } from '../../../lib/ask-fred/usage.js';

export default async function handler(req, res) {
  if (req.method !== 'GET' && req.method !== 'POST') {
    res.setHeader('Allow', ['GET', 'POST']);
    return res.status(405).json({ error: 'Method Not Allowed' });
  }

  const config = getAskFredConfig();
  const adminSession = getAdminSessionFromRequest(req, config);
  const readerSession = getReaderSessionFromRequest(req, config);
  const isAdmin = Boolean(adminSession || readerSession?.isAdmin);

  if (!config.features.publicPreviewEnabled && !isAdmin) {
    return res.status(403).json({
      error: 'Search the Box is currently in private preview.',
      previewLocked: true,
    });
  }

  try {
    const params = req.method === 'POST' ? req.body || {} : req.query || {};
    const queryText = String(params.q || '').trim();
    const searchResult = await searchTheBox(
      {
        q: queryText,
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

    // Log every non-empty Mode B search (including zero-result searches) for Questions & Logs
    if (queryText) {
      try {
        const activeEmail = readerSession?.email || adminSession?.email || null;
        let entitlement = null;
        if (activeEmail) {
          entitlement = await getReaderEntitlementByEmail(activeEmail, config).catch(() => null);
        }
        const forwarded = req.headers?.['x-forwarded-for'];
        const ip = Array.isArray(forwarded)
          ? forwarded[0]
          : String(forwarded || req.socket?.remoteAddress || 'unknown').split(',')[0].trim();
        const visitorId = activeEmail || `${ip}|${String(req.headers?.['user-agent'] || '').slice(0, 80)}`;

        await appendUsageEvent(
          {
            event_type: 'search_box',
            provider: 'postgresql_fts',
            model: 'search_the_box',
            visitor_hash: hashVisitorIdentifier(visitorId),
            latency_ms: searchResult.latencyMs ?? null,
            estimated_cost_usd: 0,
            status: 'ok',
            metadata: {
              query: queryText,
              totalCount: searchResult.totalCount || 0,
              exactCount: searchResult.exactCount || 0,
              approximateCount: searchResult.approximateCount || 0,
              fuzzy: params.fuzzy === true || params.fuzzy === 'true',
              user_email: activeEmail,
              user_name: entitlement?.full_name || readerSession?.name || (isAdmin ? 'Archive Administrator' : null),
              interest_reason: entitlement?.interest_reason || readerSession?.reason || null,
              source: isAdmin ? 'admin_preview' : 'public_search_box',
              topMatches: (searchResult.results || []).slice(0, 5).map((r) => ({
                document_id: r.document_id,
                document_title: r.display_title,
                page_number: r.page_number,
                page_verified: true,
                internal_url: r.internal_url,
              })),
            },
          },
          config
        );
      } catch (logErr) {
        console.warn('[Search the Box] Search log skipped:', logErr.message);
      }
    }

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
