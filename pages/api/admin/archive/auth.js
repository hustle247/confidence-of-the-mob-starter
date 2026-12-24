import {
  authenticateAdminCredentials,
  clearAdminSessionCookie,
  createAdminSessionToken,
  getAdminSessionFromRequest,
  setAdminSessionCookie,
} from '../../../../lib/ask-fred/auth.js';
import { getAskFredConfig } from '../../../../lib/ask-fred/config.js';
import { appendAuditLog } from '../../../../lib/ask-fred/db.js';

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store, private');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');

  const config = getAskFredConfig();
  if (!config.features.adminEnabled) {
    return res.status(403).json({ error: 'Archive administration is disabled.' });
  }

  if (req.method === 'GET') {
    const session = getAdminSessionFromRequest(req, config);
    return res.status(200).json({
      authenticated: Boolean(session),
      user: session ? { email: session.email, role: session.role, provider: session.provider } : null,
      providerMode: config.providerMode,
      isLocalDevFallback: !config.isProd && config.providerMode === 'mock',
      defaultDevEmail: !config.isProd && config.providerMode === 'mock' ? config.auth.fallbackAdminEmail : null,
    });
  }

  if (req.method === 'POST') {
    const { email, password } = req.body || {};
    const authResult = await authenticateAdminCredentials(email, password, config);
    if (!authResult.ok) {
      try {
        await appendAuditLog(
          {
            actor_email: String(email || 'unknown').toLowerCase(),
            action: 'admin.login_failed',
            resource_type: 'auth',
            ip_address: req.headers['x-forwarded-for'] || req.socket?.remoteAddress || null,
          },
          config
        );
      } catch (auditErr) {
        console.warn('[Admin Auth] Audit log skipped on login_failed:', auditErr.message);
      }
      return res.status(401).json({ error: authResult.error });
    }

    const token = createAdminSessionToken(
      { email: authResult.email, provider: authResult.provider },
      config
    );
    setAdminSessionCookie(res, token, config);

    try {
      await appendAuditLog(
        {
          actor_email: authResult.email,
          action: 'admin.login_succeeded',
          resource_type: 'auth',
          details: { provider: authResult.provider },
          ip_address: req.headers['x-forwarded-for'] || req.socket?.remoteAddress || null,
        },
        config
      );
    } catch (auditErr) {
      console.warn('[Admin Auth] Audit log skipped on login_succeeded:', auditErr.message);
    }

    return res.status(200).json({
      authenticated: true,
      user: { email: authResult.email, role: 'admin', provider: authResult.provider },
    });
  }

  if (req.method === 'DELETE') {
    const session = getAdminSessionFromRequest(req, config);
    clearAdminSessionCookie(res, config);
    if (session) {
      await appendAuditLog(
        {
          actor_email: session.email,
          action: 'admin.logout',
          resource_type: 'auth',
        },
        config
      );
    }
    return res.status(200).json({ authenticated: false });
  }

  res.setHeader('Allow', ['GET', 'POST', 'DELETE']);
  return res.status(405).json({ error: 'Method Not Allowed' });
}
