import crypto from 'crypto';
import { getAdminSessionFromRequest, parseCookies } from './auth.js';
import { getAskFredConfig } from './config.js';
import { READER_INTEREST_REASON_VALUES } from './constants.js';
import { getReaderEntitlementByEmail, upsertReaderEntitlement } from './db.js';

function base64UrlEncode(input) {
  return Buffer.from(input).toString('base64url');
}

function base64UrlDecode(str) {
  return Buffer.from(str, 'base64url').toString('utf8');
}

function timingSafeStringEqual(a, b) {
  const bufA = Buffer.from(String(a || ''), 'utf8');
  const bufB = Buffer.from(String(b || ''), 'utf8');
  if (bufA.length !== bufB.length) {
    const dummy = Buffer.alloc(bufA.length);
    crypto.timingSafeEqual(bufA, dummy);
    return false;
  }
  return crypto.timingSafeEqual(bufA, bufB);
}

export function createReaderSessionToken(payload, config = getAskFredConfig()) {
  if (!config.auth.sessionSecret) {
    throw new Error('ASK_FRED_SESSION_SECRET must be configured in production');
  }
  const nowSec = Math.floor(Date.now() / 1000);
  const fullPayload = {
    userId: payload.userId || null,
    email: String(payload.email || '').trim().toLowerCase(),
    name: String(payload.name || '').trim().slice(0, 120),
    reason: READER_INTEREST_REASON_VALUES.has(payload.reason) ? payload.reason : 'other',
    tier: payload.tier || 'free_user',
    role: 'reader',
    provider: payload.provider || 'supabase',
    iat: nowSec,
    exp: nowSec + config.auth.readerSessionTtlSeconds,
  };
  const encoded = base64UrlEncode(JSON.stringify(fullPayload));
  const sig = crypto
    .createHmac('sha256', config.auth.sessionSecret)
    .update(encoded)
    .digest('base64url');
  return `${encoded}.${sig}`;
}

export function verifyReaderSessionToken(token, config = getAskFredConfig()) {
  if (!token || !config.auth.sessionSecret) return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, providedSig] = parts;
  const expectedSig = crypto
    .createHmac('sha256', config.auth.sessionSecret)
    .update(encoded)
    .digest('base64url');
  if (!timingSafeStringEqual(providedSig, expectedSig)) return null;

  try {
    const payload = JSON.parse(base64UrlDecode(encoded));
    const nowSec = Math.floor(Date.now() / 1000);
    if (!payload.exp || payload.exp < nowSec) return null;
    if (payload.role !== 'reader' || !payload.email) return null;
    return payload;
  } catch {
    return null;
  }
}

export function setReaderSessionCookie(res, token, config = getAskFredConfig()) {
  const parts = [
    `${config.auth.readerSessionCookieName}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${config.auth.readerSessionTtlSeconds}`,
  ];
  if (config.isProd) parts.push('Secure');
  res.setHeader('Set-Cookie', parts.join('; '));
}

export function clearReaderSessionCookie(res, config = getAskFredConfig()) {
  const parts = [
    `${config.auth.readerSessionCookieName}=`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    'Max-Age=0',
  ];
  if (config.isProd) parts.push('Secure');
  res.setHeader('Set-Cookie', parts.join('; '));
}

/**
 * Returns the active reader session (or upgrades an already-signed-in admin session
 * so the founder doesn't have to sign in twice).
 */
export function getReaderSessionFromRequest(req, config = getAskFredConfig()) {
  const cookies = parseCookies(req.headers?.cookie || '');
  const readerToken = cookies[config.auth.readerSessionCookieName];
  const reader = verifyReaderSessionToken(readerToken, config);
  // Reader sessions never auto-elevate to admin; admin clearance comes exclusively
  // from the separate ask_fred_admin_session cookie verified via /admin/archive.
  if (reader) return { ...reader, isAdmin: false };

  const admin = getAdminSessionFromRequest(req, config);
  if (admin) {
    return {
      userId: null,
      email: admin.email,
      name: 'Archive Administrator',
      reason: 'researcher',
      tier: 'admin',
      role: 'admin',
      provider: admin.provider || 'admin',
      isAdmin: true,
    };
  }
  return null;
}

function validateEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(email || '').trim());
}

/**
 * Sign up a new free reader with Email + Password (uses Supabase Auth in live mode,
 * or deterministic local account in mock mode).
 */
export async function signUpReaderWithPassword(
  { email, password, name, reason = 'other', reasonNote = '', redirectTo = '' },
  config = getAskFredConfig()
) {
  const cleanEmail = String(email || '').trim().toLowerCase();
  const cleanName = String(name || '').trim().slice(0, 120);
  const cleanReason = READER_INTEREST_REASON_VALUES.has(reason) ? reason : 'other';
  const cleanNote = String(reasonNote || '').trim().slice(0, 300);

  if (!validateEmail(cleanEmail)) {
    return { ok: false, error: 'Please enter a valid email address.' };
  }
  if (!cleanName || cleanName.length < 2) {
    return { ok: false, error: 'Please enter your name.' };
  }
  if (!password || String(password).length < 8) {
    return { ok: false, error: 'Password must be at least 8 characters.' };
  }

  let userId = null;
  let requiresEmailConfirmation = false;

  if (config.auth.supabaseAuthEnabled && config.supabase.url && config.supabase.publishableKey) {
    const res = await fetch(`${config.supabase.url}/auth/v1/signup`, {
      method: 'POST',
      headers: {
        apikey: config.supabase.publishableKey,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        email: cleanEmail,
        password: String(password),
        email_redirect_to: redirectTo || undefined,
        data: {
          full_name: cleanName,
          interest_reason: cleanReason,
          interest_note: cleanNote,
        },
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      return {
        ok: false,
        error: data.msg || data.error_description || data.error || 'Unable to create account.',
      };
    }
    userId = data.user?.id || data.id || null;
    requiresEmailConfirmation = !data.access_token;
  } else {
    userId = crypto.randomUUID();
  }

  const entitlement = await upsertReaderEntitlement(
    {
      user_id: userId,
      email: cleanEmail,
      full_name: cleanName,
      interest_reason: cleanReason,
      interest_note: cleanNote,
      access_tier: 'free_user',
      daily_question_limit: config.limits.freeUserQuestionsPerDay,
    },
    config
  );

  return {
    ok: true,
    requiresEmailConfirmation,
    user: {
      userId: entitlement.user_id || userId,
      email: cleanEmail,
      name: entitlement.full_name || cleanName,
      reason: entitlement.interest_reason || cleanReason,
      tier: entitlement.access_tier || 'free_user',
      dailyQuestionLimit: entitlement.daily_question_limit ?? config.limits.freeUserQuestionsPerDay,
      provider: config.auth.supabaseAuthEnabled ? 'supabase' : 'local',
    },
  };
}

/**
 * Sign in an existing reader with Email + Password.
 */
export async function signInReaderWithPassword(
  { email, password },
  config = getAskFredConfig()
) {
  const cleanEmail = String(email || '').trim().toLowerCase();
  if (!validateEmail(cleanEmail) || !password) {
    return { ok: false, error: 'Email and password are required.' };
  }

  let userId = null;
  let metaName = '';
  let metaReason = 'other';

  if (config.auth.supabaseAuthEnabled && config.supabase.url && config.supabase.publishableKey) {
    const res = await fetch(`${config.supabase.url}/auth/v1/token?grant_type=password`, {
      method: 'POST',
      headers: {
        apikey: config.supabase.publishableKey,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ email: cleanEmail, password: String(password) }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.access_token) {
      return {
        ok: false,
        error: data.error_description || data.msg || 'Invalid email or password.',
      };
    }
    userId = data.user?.id || null;
    metaName = data.user?.user_metadata?.full_name || '';
    metaReason = data.user?.user_metadata?.interest_reason || 'other';
  } else {
    const existing = await getReaderEntitlementByEmail(cleanEmail, config);
    if (!existing) {
      return { ok: false, error: 'Account not found. Please create a free account first.' };
    }
    userId = existing.user_id;
    metaName = existing.full_name || '';
    metaReason = existing.interest_reason || 'other';
  }

  const entitlement = await upsertReaderEntitlement(
    {
      user_id: userId,
      email: cleanEmail,
      full_name: metaName || undefined,
      interest_reason: READER_INTEREST_REASON_VALUES.has(metaReason) ? metaReason : undefined,
      access_tier: config.auth.adminEmails.includes(cleanEmail) ? 'admin' : undefined,
      daily_question_limit: config.limits.freeUserQuestionsPerDay,
    },
    config
  );

  return {
    ok: true,
    user: {
      userId: entitlement.user_id || userId,
      email: cleanEmail,
      name: entitlement.full_name || metaName || cleanEmail.split('@')[0],
      reason: entitlement.interest_reason || metaReason || 'other',
      tier: entitlement.access_tier || 'free_user',
      dailyQuestionLimit: entitlement.daily_question_limit ?? config.limits.freeUserQuestionsPerDay,
      provider: config.auth.supabaseAuthEnabled ? 'supabase' : 'local',
    },
  };
}

/**
 * Sends a passwordless Magic Link via Supabase Auth OTP endpoint (and saves the user's
 * name + reason in access_entitlements + Supabase user metadata).
 */
export async function sendReaderMagicLink(
  { email, name = '', reason = 'other', reasonNote = '', redirectTo = '' },
  config = getAskFredConfig()
) {
  const cleanEmail = String(email || '').trim().toLowerCase();
  const cleanName = String(name || '').trim().slice(0, 120);
  const cleanReason = READER_INTEREST_REASON_VALUES.has(reason) ? reason : 'other';
  const cleanNote = String(reasonNote || '').trim().slice(0, 300);

  if (!validateEmail(cleanEmail)) {
    return { ok: false, error: 'Please enter a valid email address.' };
  }

  // Save profile fields up front so they are linked as soon as the magic link is clicked
  await upsertReaderEntitlement(
    {
      email: cleanEmail,
      full_name: cleanName || undefined,
      interest_reason: cleanReason,
      interest_note: cleanNote || undefined,
      access_tier: 'free_user',
      daily_question_limit: config.limits.freeUserQuestionsPerDay,
    },
    config
  );

  if (config.auth.supabaseAuthEnabled && config.supabase.url && config.supabase.publishableKey) {
    const res = await fetch(`${config.supabase.url}/auth/v1/otp`, {
      method: 'POST',
      headers: {
        apikey: config.supabase.publishableKey,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        email: cleanEmail,
        create_user: true,
        email_redirect_to: redirectTo || undefined,
        data: {
          full_name: cleanName || undefined,
          interest_reason: cleanReason,
          interest_note: cleanNote || undefined,
        },
      }),
    });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      return {
        ok: false,
        error: data.msg || data.error_description || data.error || 'Could not send magic link.',
      };
    }
    return {
      ok: true,
      magicLinkSent: true,
      message: `We emailed a sign-in link to ${cleanEmail}. Click it to open Ask Fred.`,
    };
  }

  // Local dev fallback: immediately sign in so local dev & tests work without an SMTP server
  const entitlement = await getReaderEntitlementByEmail(cleanEmail, config);
  return {
    ok: true,
    magicLinkSent: false,
    user: {
      userId: entitlement?.user_id || crypto.randomUUID(),
      email: cleanEmail,
      name: entitlement?.full_name || cleanName || cleanEmail.split('@')[0],
      reason: entitlement?.interest_reason || cleanReason,
      tier: entitlement?.access_tier || 'free_user',
      dailyQuestionLimit: entitlement?.daily_question_limit ?? config.limits.freeUserQuestionsPerDay,
      provider: 'local',
    },
  };
}

/**
 * Exchanges a Supabase Magic Link access_token (from URL hash #access_token=...)
 * for a server-verified HttpOnly Ask Fred reader session.
 */
export async function exchangeSupabaseAccessToken(accessToken, config = getAskFredConfig()) {
  if (!accessToken || !config.supabase.url || !config.supabase.publishableKey) {
    return { ok: false, error: 'Invalid or missing sign-in token.' };
  }

  const res = await fetch(`${config.supabase.url}/auth/v1/user`, {
    method: 'GET',
    headers: {
      apikey: config.supabase.publishableKey,
      Authorization: `Bearer ${accessToken}`,
    },
  });
  if (!res.ok) {
    return { ok: false, error: 'Your sign-in link has expired or is invalid. Please request a new one.' };
  }
  const user = await res.json();
  const cleanEmail = String(user.email || '').trim().toLowerCase();
  if (!cleanEmail) {
    return { ok: false, error: 'No email found on Supabase account.' };
  }

  const metaName = user.user_metadata?.full_name || '';
  const metaReason = user.user_metadata?.interest_reason || 'other';

  const entitlement = await upsertReaderEntitlement(
    {
      user_id: user.id || null,
      email: cleanEmail,
      full_name: metaName || undefined,
      interest_reason: READER_INTEREST_REASON_VALUES.has(metaReason) ? metaReason : undefined,
      access_tier: config.auth.adminEmails.includes(cleanEmail) ? 'admin' : undefined,
      daily_question_limit: config.limits.freeUserQuestionsPerDay,
    },
    config
  );

  return {
    ok: true,
    user: {
      userId: entitlement.user_id || user.id || null,
      email: cleanEmail,
      name: entitlement.full_name || metaName || cleanEmail.split('@')[0],
      reason: entitlement.interest_reason || metaReason || 'other',
      tier: entitlement.access_tier || 'free_user',
      dailyQuestionLimit: entitlement.daily_question_limit ?? config.limits.freeUserQuestionsPerDay,
      provider: 'supabase',
    },
  };
}
