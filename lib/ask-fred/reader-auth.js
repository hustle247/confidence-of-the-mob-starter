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
      access_tier: 'free_user',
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

export const GENERIC_CHECK_EMAIL_MESSAGE =
  'Check your email — if an account matches that address, we sent a link to continue. Check your spam folder if you do not see it within a minute.';

/**
 * Sends a passwordless Magic Link via Supabase Auth signInWithOtp (/auth/v1/otp).
 * Always returns the same generic "Check your email" message whether or not an account exists.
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

  // Save profile fields up front (non-admin free_user only) so they are linked on sign-in
  try {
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
  } catch {
    // Non-fatal if entitlement pre-save fails
  }

  if (config.auth.supabaseAuthEnabled && config.supabase.url && config.supabase.publishableKey) {
    const otpUrl = redirectTo
      ? `${config.supabase.url}/auth/v1/otp?redirect_to=${encodeURIComponent(redirectTo)}`
      : `${config.supabase.url}/auth/v1/otp`;

    const res = await fetch(otpUrl, {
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
    if (res.status === 429) {
      return {
        ok: false,
        rateLimited: true,
        error: 'Please wait 60 seconds before requesting another email.',
      };
    }
    // Always return the same generic message whether or not the account exists
    return {
      ok: true,
      magicLinkSent: true,
      message: GENERIC_CHECK_EMAIL_MESSAGE,
    };
  }

  // Local dev/test mode: return generic "Check your email" message
  return {
    ok: true,
    magicLinkSent: true,
    message: GENERIC_CHECK_EMAIL_MESSAGE,
  };
}

/**
 * Sends a password reset link via Supabase Auth resetPasswordForEmail (/auth/v1/recover).
 * Always returns the same generic "Check your email" message whether or not an account exists.
 */
export async function sendReaderPasswordReset(
  { email, redirectTo = '' },
  config = getAskFredConfig()
) {
  const cleanEmail = String(email || '').trim().toLowerCase();
  if (!validateEmail(cleanEmail)) {
    return { ok: false, error: 'Please enter a valid email address.' };
  }

  if (config.auth.supabaseAuthEnabled && config.supabase.url && config.supabase.publishableKey) {
    const recoverUrl = redirectTo
      ? `${config.supabase.url}/auth/v1/recover?redirect_to=${encodeURIComponent(redirectTo)}`
      : `${config.supabase.url}/auth/v1/recover`;

    const res = await fetch(recoverUrl, {
      method: 'POST',
      headers: {
        apikey: config.supabase.publishableKey,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        email: cleanEmail,
        redirect_to: redirectTo || undefined,
      }),
    });
    if (res.status === 429) {
      return {
        ok: false,
        rateLimited: true,
        error: 'Please wait 60 seconds before requesting another email.',
      };
    }
    return {
      ok: true,
      resetEmailSent: true,
      message: GENERIC_CHECK_EMAIL_MESSAGE,
    };
  }

  // Local dev/test mode: return generic "Check your email" message
  return {
    ok: true,
    resetEmailSent: true,
    message: GENERIC_CHECK_EMAIL_MESSAGE,
  };
}

/**
 * Updates a reader's password using a Supabase recovery access_token (updateUser({ password })).
 * Returns the signed-in reader profile so the user lands back on /ask-fred signed in.
 */
export async function updateReaderPasswordWithToken(
  { accessToken, newPassword },
  config = getAskFredConfig()
) {
  if (!accessToken) {
    return {
      ok: false,
      expiredLink: true,
      error: 'This password reset link has expired or has already been used. Please request a new one.',
    };
  }
  if (!newPassword || String(newPassword).length < 8) {
    return { ok: false, error: 'New password must be at least 8 characters.' };
  }

  if (config.auth.supabaseAuthEnabled && config.supabase.url && config.supabase.publishableKey) {
    const res = await fetch(`${config.supabase.url}/auth/v1/user`, {
      method: 'PUT',
      headers: {
        apikey: config.supabase.publishableKey,
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ password: String(newPassword) }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const isExpired = res.status === 401 || res.status === 403 || /expired|invalid|token/i.test(data.msg || data.error_description || '');
      return {
        ok: false,
        expiredLink: isExpired,
        error: isExpired
          ? 'This password reset link has expired or has already been used. Please request a new one.'
          : data.msg || data.error_description || data.error || 'Unable to update password.',
      };
    }

    const cleanEmail = String(data.email || '').trim().toLowerCase();
    const metaName = data.user_metadata?.full_name || '';
    const metaReason = data.user_metadata?.interest_reason || 'other';

    const entitlement = await upsertReaderEntitlement(
      {
        user_id: data.id || null,
        email: cleanEmail,
        full_name: metaName || undefined,
        interest_reason: READER_INTEREST_REASON_VALUES.has(metaReason) ? metaReason : undefined,
        access_tier: 'free_user',
        daily_question_limit: config.limits.freeUserQuestionsPerDay,
      },
      config
    );

    return {
      ok: true,
      user: {
        userId: entitlement.user_id || data.id || null,
        email: cleanEmail,
        name: entitlement.full_name || metaName || cleanEmail.split('@')[0],
        reason: entitlement.interest_reason || metaReason || 'other',
        tier: 'free_user',
        dailyQuestionLimit: entitlement.daily_question_limit ?? config.limits.freeUserQuestionsPerDay,
        provider: 'supabase',
      },
    };
  }

  // Local dev/test fallback: accept non-'expired' mock tokens
  if (String(accessToken).toLowerCase().includes('expired')) {
    return {
      ok: false,
      expiredLink: true,
      error: 'This password reset link has expired or has already been used. Please request a new one.',
    };
  }
  const cleanEmail = 'reader@example.com';
  const entitlement = await upsertReaderEntitlement(
    {
      email: cleanEmail,
      full_name: 'Archive Reader',
      interest_reason: 'researcher',
      access_tier: 'free_user',
      daily_question_limit: config.limits.freeUserQuestionsPerDay,
    },
    config
  );
  return {
    ok: true,
    user: {
      userId: entitlement.user_id || crypto.randomUUID(),
      email: cleanEmail,
      name: entitlement.full_name || 'Archive Reader',
      reason: entitlement.interest_reason || 'researcher',
      tier: 'free_user',
      dailyQuestionLimit: entitlement.daily_question_limit ?? config.limits.freeUserQuestionsPerDay,
      provider: 'local',
    },
  };
}

/**
 * Exchanges a Supabase Magic Link access_token (from URL hash #access_token=...)
 * for a server-verified HttpOnly Ask Fred reader session.
 */
export async function exchangeSupabaseAccessToken(accessToken, config = getAskFredConfig()) {
  if (!accessToken) {
    return {
      ok: false,
      expiredLink: true,
      error: 'This sign-in link has expired or has already been used. Please request a new one.',
    };
  }

  if (!config.auth.supabaseAuthEnabled || !config.supabase.url || !config.supabase.publishableKey) {
    if (String(accessToken).toLowerCase().includes('expired')) {
      return {
        ok: false,
        expiredLink: true,
        error: 'This sign-in link has expired or has already been used. Please request a new one.',
      };
    }
    const cleanEmail = 'reader@example.com';
    const entitlement = await upsertReaderEntitlement(
      {
        email: cleanEmail,
        full_name: 'Archive Reader',
        interest_reason: 'researcher',
        access_tier: 'free_user',
        daily_question_limit: config.limits.freeUserQuestionsPerDay,
      },
      config
    );
    return {
      ok: true,
      user: {
        userId: entitlement.user_id || crypto.randomUUID(),
        email: cleanEmail,
        name: entitlement.full_name || 'Archive Reader',
        reason: entitlement.interest_reason || 'researcher',
        tier: 'free_user',
        dailyQuestionLimit: entitlement.daily_question_limit ?? config.limits.freeUserQuestionsPerDay,
        provider: 'local',
      },
    };
  }

  const res = await fetch(`${config.supabase.url}/auth/v1/user`, {
    method: 'GET',
    headers: {
      apikey: config.supabase.publishableKey,
      Authorization: `Bearer ${accessToken}`,
    },
  });
  if (!res.ok) {
    return {
      ok: false,
      expiredLink: true,
      error: 'This sign-in link has expired or has already been used. Please request a new one.',
    };
  }
  const user = await res.json();
  const cleanEmail = String(user.email || '').trim().toLowerCase();
  if (!cleanEmail) {
    return {
      ok: false,
      expiredLink: true,
      error: 'This sign-in link has expired or is invalid. Please request a new one.',
    };
  }

  const metaName = user.user_metadata?.full_name || '';
  const metaReason = user.user_metadata?.interest_reason || 'other';

  const entitlement = await upsertReaderEntitlement(
    {
      user_id: user.id || null,
      email: cleanEmail,
      full_name: metaName || undefined,
      interest_reason: READER_INTEREST_REASON_VALUES.has(metaReason) ? metaReason : undefined,
      access_tier: 'free_user',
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
      tier: 'free_user',
      dailyQuestionLimit: entitlement.daily_question_limit ?? config.limits.freeUserQuestionsPerDay,
      provider: 'supabase',
    },
  };
}
