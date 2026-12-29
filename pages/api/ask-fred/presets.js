import { getAdminSessionFromRequest } from '../../../lib/ask-fred/auth.js';
import { getAskFredConfig } from '../../../lib/ask-fred/config.js';
import { listPublicApprovedPresets } from '../../../lib/ask-fred/presets.js';

export default async function handler(req, res) {
  if (req.method !== 'GET') {
    res.setHeader('Allow', ['GET']);
    return res.status(405).json({ error: 'Method Not Allowed' });
  }

  const config = getAskFredConfig();
  const adminSession = getAdminSessionFromRequest(req, config);
  const isAdmin = Boolean(adminSession);

  if (!config.features.publicPreviewEnabled && !isAdmin) {
    return res.status(200).json({ presets: [] });
  }

  try {
    const approved = await listPublicApprovedPresets(
      { allowSynthetic: config.providerMode === 'mock' },
      config
    );
    res.setHeader('Cache-Control', 'no-store');
    return res.status(200).json({
      presets: approved.map((p) => ({
        id: p.id,
        question: p.question,
        display_order: p.display_order,
        updated_at: p.updated_at,
      })),
    });
  } catch (err) {
    console.error('[Public Presets Error]', err);
    return res.status(200).json({ presets: [] });
  }
}
