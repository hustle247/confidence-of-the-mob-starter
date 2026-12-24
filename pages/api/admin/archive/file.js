import path from 'path';
import { requireAdmin } from '../../../../lib/ask-fred/auth';
import { getAskFredConfig } from '../../../../lib/ask-fred/config';
import { readObject, verifyLocalStorageToken } from '../../../../lib/ask-fred/storage';

const MIME_BY_EXT = {
  '.svg': 'image/svg+xml',
  '.webp': 'image/webp',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.tif': 'image/tiff',
  '.tiff': 'image/tiff',
  '.pdf': 'application/pdf',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
};

export default async function handler(req, res) {
  const session = requireAdmin(req, res);
  if (!session) return;

  if (req.method !== 'GET') {
    res.setHeader('Allow', ['GET']);
    return res.status(405).json({ error: 'Method Not Allowed' });
  }

  const config = getAskFredConfig();
  const payload = verifyLocalStorageToken(req.query.token, config);
  if (!payload || payload.action !== 'read' || !payload.objectPath) {
    return res.status(403).json({ error: 'Invalid or expired file preview token.' });
  }

  try {
    const buffer = await readObject({
      objectPath: payload.objectPath,
      visibility: payload.visibility === 'public' ? 'public' : 'private',
      config,
    });

    if (!buffer) {
      return res.status(404).json({ error: 'File not found.' });
    }

    const ext = path.extname(payload.objectPath).toLowerCase();
    res.setHeader('Content-Type', MIME_BY_EXT[ext] || 'application/octet-stream');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'");
    return res.status(200).send(buffer);
  } catch (err) {
    console.error('[Admin File Preview Error]', err);
    return res.status(500).json({ error: 'Unable to load preview file.' });
  }
}
