import crypto from 'crypto';
import { getAskFredConfig } from './config.js';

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
    // Still execute timingSafeEqual on dummy equal-length buffers to reduce timing leak
    const dummy = Buffer.alloc(bufA.length);
    crypto.timingSafeEqual(bufA, dummy);
    return false;
  }
  return crypto.timingSafeEqual(bufA, bufB);
}

export function parseCookies(cookieHeader = '') {
  const result = {};
  if (!cookieHeader) return result;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) {
      try {
        result[key] = decodeURIComponent(val);
      } catch {
        result[key] = val;
      }
    }
  }
  return result;
}

export function createAdminSessionToken(payload, config = getAskFredConfig()) {
  if (!config.auth.sessionSecret) {
    throw new Error('ASK_FRED_SESSION_SECRET must be configured in production');
  }
  const nowSec = Math.floor(Date.now() / 1000);
  const fullPayload = {
    email: payload.email.toLowerCase(),
    role: 'admin',
    provider: payload.provider || 'local',
    iat: nowSec,
    exp: nowSec + config.auth.sessionTtlSeconds,
  };
  const encoded = base64UrlEncode(JSON.stringify(fullPayload));
  const sig = crypto
    .createHmac('sha256', config.auth.sessionSecret)
    .update(encoded)
    .digest('base64url');
  return `${encoded}.${sig}`;
}

export function verifyAdminSessionToken(token, config = getAskFredConfig()) {
  if (!token || !config.auth.sessionSecret) return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, providedSig] = parts;
  const expectedSig = crypto
    .createHmac('sha256', config.auth.sessionSecret)
    .update(encoded)
    .digest('base64url');

  if (!timingSafeStringEqual(providedSig, expectedSig)) {
    return null;
  }

  try {
    const payload = JSON.parse(base64UrlDecode(encoded));
    const nowSec = Math.floor(Date.now() / 1000);
    if (!payload.exp || payload.exp < nowSec) return null;
    if (payload.role !== 'admin') return null;
    if (!config.auth.adminEmails.includes(String(payload.email || '').toLowerCase())) {
      return null;
    }
    return payload;
  } catch {
    return null;
  }
}

export function setAdminSessionCookie(res, token, config = getAskFredConfig()) {
  const parts = [
    `${config.auth.sessionCookieName}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${config.auth.sessionTtlSeconds}`,
  ];
  if (config.isProd) {
    parts.push('Secure');
  }
  res.setHeader('Set-Cookie', parts.join('; '));
}

export function clearAdminSessionCookie(res, config = getAskFredConfig()) {
  const parts = [
    `${config.auth.sessionCookieName}=`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    'Max-Age=0',
  ];
  if (config.isProd) {
    parts.push('Secure');
  }
  res.setHeader('Set-Cookie', parts.join('; '));
}

export async function authenticateAdminCredentials(email, password, config = getAskFredConfig()) {
  const normalizedEmail = String(email || '').trim().toLowerCase();
  const rawPassword = String(password || '');

  if (!normalizedEmail || !rawPassword) {
    return { ok: false, error: 'Email and password are required.' };
  }

  if (!config.auth.adminEmails.includes(normalizedEmail)) {
    return { ok: false, error: 'Invalid administrator credentials.' };
  }

  // 1. Prefer Supabase Auth when configured
  if (config.auth.supabaseAuthEnabled && config.providerMode === 'live') {
    try {
      const response = await fetch(`${config.supabase.url}/auth/v1/token?grant_type=password`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          apikey: config.supabase.anonKey,
        },
        body: JSON.stringify({ email: normalizedEmail, password: rawPassword }),
      });

      if (!response.ok) {
        return { ok: false, error: 'Invalid administrator credentials.' };
      }

      const data = await response.json();
      const verifiedEmail = String(data?.user?.email || '').toLowerCase();
      if (!verifiedEmail || !config.auth.adminEmails.includes(verifiedEmail)) {
        return { ok: false, error: 'Account is not authorized for archive administration.' };
      }

      return { ok: true, email: verifiedEmail, provider: 'supabase' };
    } catch (err) {
      return { ok: false, error: `Authentication service unavailable: ${err.message}` };
    }
  }

  // 2. Fallback / Local solo-founder passphrase authentication
  if (!config.auth.fallbackAdminPassword) {
    return { ok: false, error: 'Admin authentication is not configured on the server.' };
  }

  const emailMatches = timingSafeStringEqual(normalizedEmail, config.auth.fallbackAdminEmail);
  const passwordMatches = timingSafeStringEqual(rawPassword, config.auth.fallbackAdminPassword);

  if (!emailMatches || !passwordMatches) {
    return { ok: false, error: 'Invalid administrator credentials.' };
  }

  return { ok: true, email: normalizedEmail, provider: 'local' };
}

export function getAdminSessionFromRequest(req, config = getAskFredConfig()) {
  const cookies = parseCookies(req.headers?.cookie || '');
  const token = cookies[config.auth.sessionCookieName];
  if (token) {
    const verified = verifyAdminSessionToken(token, config);
    if (verified) return verified;
  }
  return null;
}

export function requireAdmin(req, res) {
  const config = getAskFredConfig();
  if (!config.features.adminEnabled) {
    res.status(403).json({ error: 'Archive administration is disabled.' });
    return null;
  }

  const session = getAdminSessionFromRequest(req, config);
  if (!session) {
    res.status(401).json({ error: 'Administrator authentication required.' });
    return null;
  }

  // Ensure admin responses are never cached publicly
  res.setHeader('Cache-Control', 'no-store, private');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  return session;
}
