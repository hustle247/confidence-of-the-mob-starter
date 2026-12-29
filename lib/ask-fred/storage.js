import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { getAskFredConfig } from './config.js';

// -----------------------------------------------------------------------------
// Standard Permanent Storage Path Helpers (Section 7)
// -----------------------------------------------------------------------------
export function getArchivePaths(documentId, extension = '.pdf') {
  const cleanExt = extension.startsWith('.') ? extension.toLowerCase() : `.${extension.toLowerCase()}`;
  const prefix = `archive/${documentId}`;
  return {
    prefix,
    original: `${prefix}/original/original${cleanExt}`,
    pageImage: (pageNumber, ext = 'webp') =>
      `${prefix}/pages/${String(pageNumber).padStart(4, '0')}.${ext}`,
    ocrRawJson: `${prefix}/ocr/raw.json`,
    ocrRawTxt: `${prefix}/ocr/raw.txt`,
    reviewedMarkdown: `${prefix}/reviewed/transcription.md`,
    reviewedPagesJson: `${prefix}/reviewed/pages.json`,
    metadataJson: `${prefix}/metadata/metadata.json`,
    publicApprovedPdf: `${prefix}/public/approved.pdf`,
    publicApprovedText: `${prefix}/public/approved.txt`,
    publicThumbnail: `${prefix}/public/thumbnail.webp`,
    publicPageImage: (pageNumber, ext = 'webp') =>
      `${prefix}/public/pages/${String(pageNumber).padStart(4, '0')}.${ext}`,
  };
}

// -----------------------------------------------------------------------------
// Google OAuth2 Service Account Access Token (Pure Node Crypto, Zero gRPC)
// -----------------------------------------------------------------------------
let cachedGcpToken = { token: null, expiresAtMs: 0 };

export async function getGcpAccessToken(
  scopes = [
    'https://www.googleapis.com/auth/devstorage.read_write',
    'https://www.googleapis.com/auth/cloud-platform',
  ],
  config = getAskFredConfig()
) {
  const nowMs = Date.now();
  if (cachedGcpToken.token && cachedGcpToken.expiresAtMs - 60000 > nowMs) {
    return cachedGcpToken.token;
  }

  const email = config.gcp.serviceAccountEmail;
  const privateKey = config.gcp.serviceAccountPrivateKey;
  if (!email || !privateKey) {
    throw new Error('GCP service account credentials are not configured.');
  }

  const iat = Math.floor(nowMs / 1000);
  const exp = iat + 3600;
  const header = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT' })).toString('base64url');
  const claim = Buffer.from(
    JSON.stringify({
      iss: email,
      scope: scopes.join(' '),
      aud: 'https://oauth2.googleapis.com/token',
      iat,
      exp,
    })
  ).toString('base64url');

  const signer = crypto.createSign('RSA-SHA256');
  signer.update(`${header}.${claim}`);
  const signature = signer.sign(privateKey, 'base64url');
  const assertion = `${header}.${claim}.${signature}`;

  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion,
    }),
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Failed to obtain GCP access token (${res.status}): ${errText}`);
  }

  const data = await res.json();
  cachedGcpToken = {
    token: data.access_token,
    expiresAtMs: nowMs + (data.expires_in || 3600) * 1000,
  };
  return cachedGcpToken.token;
}

// -----------------------------------------------------------------------------
// GCS V4 Signed URL Generator (Direct-to-Storage PUT / Short-Lived GET)
// -----------------------------------------------------------------------------
export function generateGcsV4SignedUrl({
  bucket,
  objectPath,
  method = 'GET',
  contentType = '',
  expiresInSeconds = 900,
  config = getAskFredConfig(),
}) {
  const email = config.gcp.serviceAccountEmail;
  const privateKey = config.gcp.serviceAccountPrivateKey;
  if (!email || !privateKey) {
    throw new Error('GCP service account credentials required for V4 signed URLs.');
  }

  const now = new Date();
  const datestamp = now.toISOString().slice(0, 10).replace(/-/g, '');
  const timestamp = `${datestamp}T${now.toISOString().slice(11, 19).replace(/:/g, '')}Z`;
  const credentialScope = `${datestamp}/auto/storage/goog4_request`;
  const credential = `${email}/${credentialScope}`;
  const host = 'storage.googleapis.com';

  const encodedObject = objectPath
    .split('/')
    .map((seg) => encodeURIComponent(seg))
    .join('/');
  const canonicalUri = `/${bucket}/${encodedObject}`;

  const signedHeadersList = ['host'];
  const canonicalHeadersLines = [`host:${host}`];
  if (contentType && method === 'PUT') {
    signedHeadersList.push('content-type');
    canonicalHeadersLines.push(`content-type:${contentType}`);
  }
  signedHeadersList.sort();
  canonicalHeadersLines.sort();
  const signedHeaders = signedHeadersList.join(';');
  const canonicalHeaders = `${canonicalHeadersLines.join('\n')}\n`;

  const queryParams = new Map([
    ['X-Goog-Algorithm', 'GOOG4-RSA-SHA256'],
    ['X-Goog-Credential', credential],
    ['X-Goog-Date', timestamp],
    ['X-Goog-Expires', String(Math.min(Math.max(expiresInSeconds, 60), 604800))],
    ['X-Goog-SignedHeaders', signedHeaders],
  ]);

  const canonicalQueryString = Array.from(queryParams.entries())
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
    .join('&');

  const canonicalRequest = [
    method,
    canonicalUri,
    canonicalQueryString,
    canonicalHeaders,
    signedHeaders,
    'UNSIGNED-PAYLOAD',
  ].join('\n');

  const canonicalHash = crypto.createHash('sha256').update(canonicalRequest).digest('hex');
  const stringToSign = ['GOOG4-RSA-SHA256', timestamp, credentialScope, canonicalHash].join('\n');

  const signer = crypto.createSign('RSA-SHA256');
  signer.update(stringToSign);
  const signature = signer.sign(privateKey, 'hex');

  return `https://${host}${canonicalUri}?${canonicalQueryString}&X-Goog-Signature=${signature}`;
}

// -----------------------------------------------------------------------------
// Local Dev Signed Token Helpers (Exercises Same 2-Step Direct Upload Flow)
// -----------------------------------------------------------------------------
export function signLocalStorageToken(payload, ttlSeconds = 900, config = getAskFredConfig()) {
  const secret = config.auth.sessionSecret || 'ask-fred-local-dev-token-secret';
  const body = {
    ...payload,
    exp: Math.floor(Date.now() / 1000) + ttlSeconds,
  };
  const encoded = Buffer.from(JSON.stringify(body)).toString('base64url');
  const sig = crypto.createHmac('sha256', secret).update(encoded).digest('base64url');
  return `${encoded}.${sig}`;
}

export function verifyLocalStorageToken(token, config = getAskFredConfig()) {
  const secret = config.auth.sessionSecret || 'ask-fred-local-dev-token-secret';
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  const expected = crypto.createHmac('sha256', secret).update(encoded).digest('base64url');
  if (sig.length !== expected.length) return null;
  if (!crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return null;
  try {
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
    if (!parsed.exp || parsed.exp < Math.floor(Date.now() / 1000)) return null;
    return parsed;
  } catch {
    return null;
  }
}

// -----------------------------------------------------------------------------
// Local Filesystem Helpers (Path Traversal Hardened)
// -----------------------------------------------------------------------------
function resolveLocalSafePath(visibility, objectPath, config = getAskFredConfig()) {
  const baseDir =
    visibility === 'public' ? config.local.publicStorageDir : config.local.privateStorageDir;
  fs.mkdirSync(baseDir, { recursive: true });
  const normalized = objectPath.replace(/^\/+/, '');
  const resolved = path.resolve(baseDir, normalized);
  if (!resolved.startsWith(path.resolve(baseDir) + path.sep)) {
    throw new Error('Invalid storage path.');
  }
  return resolved;
}

// -----------------------------------------------------------------------------
// Unified Storage Operations (GCS in Live Mode, Local FS in Mock Mode)
// -----------------------------------------------------------------------------
export async function createSignedUploadUrl({
  documentId,
  objectPath,
  contentType,
  maxBytes,
  config = getAskFredConfig(),
}) {
  const expiresInSeconds = config.gcp.signedUrlTtlSeconds;

  if (config.providers.useGcs) {
    const url = generateGcsV4SignedUrl({
      bucket: config.gcp.privateBucket,
      objectPath,
      method: 'PUT',
      contentType,
      expiresInSeconds,
      config,
    });
    return {
      url,
      method: 'PUT',
      headers: { 'Content-Type': contentType },
      bucket: config.gcp.privateBucket,
      objectPath,
      expiresAt: new Date(Date.now() + expiresInSeconds * 1000).toISOString(),
      mode: 'gcs',
    };
  }

  const token = signLocalStorageToken(
    {
      action: 'upload',
      documentId,
      objectPath,
      contentType,
      maxBytes,
      visibility: 'private',
    },
    expiresInSeconds,
    config
  );

  return {
    url: `/api/admin/archive/local-upload?token=${encodeURIComponent(token)}`,
    method: 'PUT',
    headers: { 'Content-Type': contentType },
    bucket: 'local-archive-private',
    objectPath,
    expiresAt: new Date(Date.now() + expiresInSeconds * 1000).toISOString(),
    mode: 'local',
  };
}

export async function createSignedReadUrl({
  objectPath,
  visibility = 'private',
  expiresInSeconds = 300,
  config = getAskFredConfig(),
}) {
  if (!objectPath) return null;

  if (config.providers.useGcs) {
    const bucket = visibility === 'public' ? config.gcp.publicBucket : config.gcp.privateBucket;
    return generateGcsV4SignedUrl({
      bucket,
      objectPath,
      method: 'GET',
      expiresInSeconds,
      config,
    });
  }

  const token = signLocalStorageToken(
    { action: 'read', objectPath, visibility },
    expiresInSeconds,
    config
  );
  return `/api/admin/archive/file?token=${encodeURIComponent(token)}`;
}

export async function writeObject({
  objectPath,
  buffer,
  contentType = 'application/octet-stream',
  visibility = 'private',
  allowOverwrite = true,
  config = getAskFredConfig(),
}) {
  const data = Buffer.isBuffer(buffer) ? buffer : Buffer.from(String(buffer), 'utf8');

  if (config.providers.useGcs) {
    const bucket = visibility === 'public' ? config.gcp.publicBucket : config.gcp.privateBucket;
    const accessToken = await getGcpAccessToken(undefined, config);
    const generationParam = allowOverwrite ? '' : '&ifGenerationMatch=0';
    const endpoint = `https://storage.googleapis.com/upload/storage/v1/b/${encodeURIComponent(
      bucket
    )}/o?uploadType=media&name=${encodeURIComponent(objectPath)}${generationParam}`;

    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': contentType,
      },
      body: data,
    });
    if (!res.ok) {
      const txt = await res.text();
      throw new Error(`GCS write failed (${res.status}): ${txt}`);
    }
    return { bucket, objectPath, sizeBytes: data.length };
  }

  const fullPath = resolveLocalSafePath(visibility, objectPath, config);
  if (!allowOverwrite && fs.existsSync(fullPath)) {
    throw new Error(`Immutable archival object already exists: ${objectPath}`);
  }
  fs.mkdirSync(path.dirname(fullPath), { recursive: true });
  fs.writeFileSync(fullPath, data);
  return {
    bucket: visibility === 'public' ? 'local-archive-public' : 'local-archive-private',
    objectPath,
    sizeBytes: data.length,
  };
}

export async function writeOriginalImmutable({
  objectPath,
  buffer,
  contentType,
  config = getAskFredConfig(),
}) {
  return writeObject({
    objectPath,
    buffer,
    contentType,
    visibility: 'private',
    allowOverwrite: false,
    config,
  });
}

export async function readObject({
  objectPath,
  visibility = 'private',
  config = getAskFredConfig(),
}) {
  if (config.providers.useGcs) {
    const bucket = visibility === 'public' ? config.gcp.publicBucket : config.gcp.privateBucket;
    const accessToken = await getGcpAccessToken(undefined, config);
    const endpoint = `https://storage.googleapis.com/storage/v1/b/${encodeURIComponent(
      bucket
    )}/o/${encodeURIComponent(objectPath)}?alt=media`;
    const res = await fetch(endpoint, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (res.status === 404) return null;
    if (!res.ok) {
      throw new Error(`GCS read failed (${res.status}): ${await res.text()}`);
    }
    return Buffer.from(await res.arrayBuffer());
  }

  const fullPath = resolveLocalSafePath(visibility, objectPath, config);
  if (!fs.existsSync(fullPath)) return null;
  return fs.readFileSync(fullPath);
}

export async function deleteObject({
  objectPath,
  visibility = 'public',
  config = getAskFredConfig(),
}) {
  // Never allow deleting original/ objects via this helper
  if (objectPath.includes('/original/')) {
    throw new Error('Deleting original historical evidence is forbidden.');
  }

  if (config.providers.useGcs) {
    const bucket = visibility === 'public' ? config.gcp.publicBucket : config.gcp.privateBucket;
    const accessToken = await getGcpAccessToken(undefined, config);
    const endpoint = `https://storage.googleapis.com/storage/v1/b/${encodeURIComponent(
      bucket
    )}/o/${encodeURIComponent(objectPath)}`;
    const res = await fetch(endpoint, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (res.status === 404) return false;
    if (!res.ok) {
      throw new Error(`GCS delete failed (${res.status}): ${await res.text()}`);
    }
    return true;
  }

  const fullPath = resolveLocalSafePath(visibility, objectPath, config);
  if (!fs.existsSync(fullPath)) return false;
  fs.unlinkSync(fullPath);
  return true;
}

export async function listObjectsByPrefix({
  prefix,
  visibility = 'private',
  config = getAskFredConfig(),
}) {
  if (config.providers.useGcs) {
    const bucket = visibility === 'public' ? config.gcp.publicBucket : config.gcp.privateBucket;
    const accessToken = await getGcpAccessToken(undefined, config);
    const allItems = [];
    let pageToken = null;
    for (let page = 0; page < 50; page += 1) {
      const qs = new URLSearchParams({ prefix });
      if (pageToken) qs.set('pageToken', pageToken);
      const endpoint = `https://storage.googleapis.com/storage/v1/b/${encodeURIComponent(
        bucket
      )}/o?${qs.toString()}`;
      const res = await fetch(endpoint, {
        headers: { Authorization: `Bearer ${accessToken}` },
      });
      if (!res.ok) break;
      const data = await res.json();
      for (const item of data.items || []) {
        allItems.push({
          objectPath: item.name,
          sizeBytes: Number(item.size || 0),
        });
      }
      if (!data.nextPageToken) break;
      pageToken = data.nextPageToken;
    }
    return allItems;
  }

  const baseDir =
    visibility === 'public' ? config.local.publicStorageDir : config.local.privateStorageDir;
  if (!fs.existsSync(baseDir)) return [];

  const results = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else {
        const rel = path.relative(baseDir, full).split(path.sep).join('/');
        if (!prefix || rel.startsWith(prefix)) {
          const stat = fs.statSync(full);
          results.push({ objectPath: rel, sizeBytes: stat.size });
        }
      }
    }
  };
  walk(baseDir);
  return results;
}

export async function calculateLocalStorageBytes(config = getAskFredConfig()) {
  const priv = await listObjectsByPrefix({ prefix: 'archive/', visibility: 'private', config });
  const pub = await listObjectsByPrefix({ prefix: 'archive/', visibility: 'public', config });
  return [...priv, ...pub].reduce((sum, item) => sum + (item.sizeBytes || 0), 0);
}

/**
 * Permanently purges all stored files (original, OCR, pages, reviewed, metadata, public)
 * for a single unpublished/accidental document under `archive/{documentId}/`.
 * Strictly scoped to that single document UUID prefix.
 */
export async function purgeDocumentStorage({
  documentId,
  storagePrefix = null,
  config = getAskFredConfig(),
}) {
  const cleanId = String(documentId || '').trim();
  if (!cleanId || cleanId.includes('/') || cleanId.includes('..')) {
    throw new Error('Invalid documentId for storage purge.');
  }
  const expectedPrefix = `archive/${cleanId}/`;
  const normalizedPrefix = storagePrefix
    ? `${String(storagePrefix).replace(/^\/+|\/+$/g, '')}/`
    : expectedPrefix;
  if (normalizedPrefix !== expectedPrefix) {
    throw new Error(`Refusing to purge unexpected storage prefix: ${normalizedPrefix}`);
  }

  const deleteBucketPrefix = async (visibility) => {
    const items = await listObjectsByPrefix({ prefix: expectedPrefix, visibility, config });
    if (items.length === 0) return { deletedCount: 0, freedBytes: 0 };

    if (config.providers.useGcs) {
      const bucket = visibility === 'public' ? config.gcp.publicBucket : config.gcp.privateBucket;
      const accessToken = await getGcpAccessToken(undefined, config);
      let deletedCount = 0;
      let freedBytes = 0;

      // Delete in parallel batches of 10
      for (let i = 0; i < items.length; i += 10) {
        const batch = items.slice(i, i + 10);
        await Promise.all(
          batch.map(async (item) => {
            const endpoint = `https://storage.googleapis.com/storage/v1/b/${encodeURIComponent(
              bucket
            )}/o/${encodeURIComponent(item.objectPath)}`;
            const res = await fetch(endpoint, {
              method: 'DELETE',
              headers: { Authorization: `Bearer ${accessToken}` },
            });
            if (res.ok || res.status === 404) {
              deletedCount += 1;
              freedBytes += Number(item.sizeBytes || 0);
            } else {
              console.warn(`[Storage Purge] Failed to delete ${bucket}/${item.objectPath} (${res.status})`);
            }
          })
        );
      }
      return { deletedCount, freedBytes };
    }

    // Local filesystem mock mode
    let deletedCount = 0;
    let freedBytes = 0;
    for (const item of items) {
      const fullPath = resolveLocalSafePath(visibility, item.objectPath, config);
      if (fs.existsSync(fullPath)) {
        fs.unlinkSync(fullPath);
        deletedCount += 1;
        freedBytes += Number(item.sizeBytes || 0);
      }
    }
    try {
      const baseDir =
        visibility === 'public' ? config.local.publicStorageDir : config.local.privateStorageDir;
      const docDir = path.resolve(baseDir, 'archive', cleanId);
      if (docDir.startsWith(path.resolve(baseDir) + path.sep) && fs.existsSync(docDir)) {
        fs.rmSync(docDir, { recursive: true, force: true });
      }
    } catch {
      // ignore cleanup error on empty dir
    }
    return { deletedCount, freedBytes };
  };

  const [priv, pub] = await Promise.all([
    deleteBucketPrefix('private'),
    deleteBucketPrefix('public'),
  ]);

  return {
    deletedPrivateCount: priv.deletedCount,
    deletedPublicCount: pub.deletedCount,
    totalDeleted: priv.deletedCount + pub.deletedCount,
    freedBytes: priv.freedBytes + pub.freedBytes,
  };
}
