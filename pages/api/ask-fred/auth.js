import { getAskFredConfig } from '../../../lib/ask-fred/config.js';
import { getReaderEntitlementByEmail } from '../../../lib/ask-fred/db.js';
import {
  clearReaderSessionCookie,
  createReaderSessionToken,
  exchangeSupabaseAccessToken,
  getReaderSessionFromRequest,
  sendReaderMagicLink,
  setReaderSessionCookie,
  signInReaderWithPassword,
  signUpReaderWithPassword,
} from '../../../lib/ask-fred/reader-auth.js';
import { countVisitorQuestionsToday, hashVisitorIdentifier } from '../../../lib/ask-fred/usage.js';

export default async function handler(req, res) {
  const config = getAskFredConfig();

  if (req.method === 'GET') {
    const session = getReaderSessionFromRequest(req, config);
    if (!session) {
      return res.status(200).json({
        authenticated: false,
        requireAccount: config.features.requireReaderAccount,
        supabaseAuthEnabled: config.auth.supabaseAuthEnabled,
      });
    }

    let entitlement = null;
    try {
      entitlement = await getReaderEntitlementByEmail(session.email, config);
    } catch {
      // Non-fatal if entitlement lookup fails
    }

    const dailyLimit = session.isAdmin
      ? null
      : entitlement?.daily_question_limit ?? config.limits.freeUserQuestionsPerDay;
    const visitorHash = hashVisitorIdentifier(session.email);
    const usedToday = session.isAdmin ? 0 : await countVisitorQuestionsToday(visitorHash, config);

    return res.status(200).json({
      authenticated: true,
      requireAccount: config.features.requireReaderAccount,
      user: {
        userId: entitlement?.user_id || session.userId || null,
        email: session.email,
        name: entitlement?.full_name || session.name || session.email.split('@')[0],
        reason: entitlement?.interest_reason || session.reason || 'other',
        tier: session.isAdmin ? 'admin' : entitlement?.access_tier || session.tier || 'free_user',
        isAdmin: Boolean(session.isAdmin),
        dailyLimit,
        usedToday,
        remainingToday: dailyLimit != null ? Math.max(0, dailyLimit - usedToday) : null,
      },
    });
  }

  if (req.method === 'DELETE') {
    clearReaderSessionCookie(res, config);
    return res.status(200).json({ ok: true });
  }

  if (req.method === 'POST') {
    const {
      action = 'signin',
      email = '',
      password = '',
      name = '',
      reason = 'other',
      reasonNote = '',
      accessToken = '',
    } = req.body || {};

    try {
      let result;

      const proto = req.headers['x-forwarded-proto'] || (config.isProd ? 'https' : 'http');
      const host = req.headers['x-forwarded-host'] || req.headers.host || 'localhost:3000';
      const redirectTo = `${proto}://${host}/ask-fred`;

      if (action === 'signup') {
        result = await signUpReaderWithPassword(
          { email, password, name, reason, reasonNote, redirectTo },
          config
        );
      } else if (action === 'magic_link') {
        result = await sendReaderMagicLink(
          { email, name, reason, reasonNote, redirectTo },
          config
        );
      } else if (action === 'magic_exchange') {
        result = await exchangeSupabaseAccessToken(accessToken, config);
      } else {
        result = await signInReaderWithPassword({ email, password }, config);
      }

      if (!result.ok) {
        return res.status(400).json({ error: result.error || 'Authentication failed.' });
      }

      if (result.magicLinkSent) {
        return res.status(200).json({
          ok: true,
          magicLinkSent: true,
          message: result.message,
        });
      }

      if (result.requiresEmailConfirmation) {
        return res.status(200).json({
          ok: true,
          requiresEmailConfirmation: true,
          message: `Account created! Check ${result.user.email} to confirm your email, then sign in.`,
        });
      }

      const token = createReaderSessionToken(result.user, config);
      setReaderSessionCookie(res, token, config);
      return res.status(200).json({
        ok: true,
        authenticated: true,
        user: result.user,
      });
    } catch (err) {
      console.error('[Reader Auth Error]', err);
      return res.status(500).json({ error: err.message || 'Authentication service error.' });
    }
  }

  res.setHeader('Allow', ['GET', 'POST', 'DELETE']);
  return res.status(405).json({ error: 'Method Not Allowed' });
}
