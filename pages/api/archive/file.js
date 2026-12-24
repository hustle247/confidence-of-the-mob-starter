import path from 'path';
import { getAskFredConfig } from '../../../lib/ask-fred/config.js';
import { readObject, verifyLocalStorageToken } from '../../../lib/ask-fred/storage.js';

const MIME_BY_EXT = {
  '.svg': 'image/svg+xml',
  '.webp': 'image/webp',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.pdf': 'application/pdf',
};

/**
 * Serves ONLY approved public derivative files via short-lived signed tokens.
 * Private originals and raw OCR can NEVER be served by this endpoint.
 */
export default async function handler(req, res) {
  if (req.method !== 'GET') {
    res.setHeader('Allow', ['GET']);
    return res.status(405).json({ error: 'Method Not Allowed' });
  }

  const config = getAskFredConfig();
  const payload = verifyLocalStorageToken(req.query.token, config);

  if (
    !payload ||
    payload.action !== 'public_read' ||
    payload.visibility !== 'public' ||
    !payload.objectPath ||
    payload.objectPath.includes('/original/') ||
    payload.objectPath.includes('/ocr/')
  ) {
    return res.status(403).json({ error: 'Invalid or expired public document token.' });
  }

  try {
    // Try public bucket first; in mock mode if a seed fixture stored its preview in private pages/
    // for an explicitly approved public page, still strictly block original/ and ocr/
    let buffer = await readObject({
      objectPath: payload.objectPath,
      visibility: 'public',
      config,
    });

    if (!buffer && config.providerMode === 'mock' && payload.objectPath.includes('/pages/')) {
      buffer = await readObject({
        objectPath: payload.objectPath,
        visibility: 'private',
        config,
      });
    }

    if (!buffer) {
      return res.status(404).json({ error: 'Approved page image not found.' });
    }

    const ext = path.extname(payload.objectPath).toLowerCase();
    res.setHeader('Content-Type', MIME_BY_EXT[ext] || 'application/octet-stream');
    res.setHeader('Cache-Control', 'private, max-age=180');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'");
    return res.status(200).send(buffer);
  } catch (err) {
    console.error('[Public File Stream Error]', err);
    return res.status(500).json({ error: 'Unable to load public page image.' });
  }
}
