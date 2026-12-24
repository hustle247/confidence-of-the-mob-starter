import { requireAdmin } from '../../../../lib/ask-fred/auth.js';
import { getAskFredConfig } from '../../../../lib/ask-fred/config.js';
import {
  verifyLocalStorageToken,
  writeOriginalImmutable,
} from '../../../../lib/ask-fred/storage.js';

export const config = {
  api: {
    bodyParser: false,
  },
};

async function readStreamBuffer(req, maxBytes) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = typeof chunk === 'string' ? Buffer.from(chunk) : chunk;
    total += buf.length;
    if (total > maxBytes) {
      throw new Error(`Upload exceeds maximum allowed size (${Math.round(maxBytes / (1024 * 1024))} MB).`);
    }
    chunks.push(buf);
  }
  return Buffer.concat(chunks);
}

export default async function handler(req, res) {
  const session = requireAdmin(req, res);
  if (!session) return;

  if (req.method !== 'PUT') {
    res.setHeader('Allow', ['PUT']);
    return res.status(405).json({ error: 'Method Not Allowed' });
  }

  const appConfig = getAskFredConfig();
  if (appConfig.providers.useGcs) {
    return res.status(400).json({ error: 'Direct GCS signed upload is active; local upload route is disabled.' });
  }

  const token = req.query.token;
  const payload = verifyLocalStorageToken(token, appConfig);
  if (!payload || payload.action !== 'upload' || !payload.objectPath) {
    return res.status(403).json({ error: 'Invalid or expired signed upload token.' });
  }

  try {
    const maxBytes = payload.maxBytes || appConfig.limits.maxFileSizeBytes;
    const buffer = await readStreamBuffer(req, maxBytes);
    if (buffer.length === 0) {
      return res.status(400).json({ error: 'Empty upload body.' });
    }

    await writeOriginalImmutable({
      objectPath: payload.objectPath,
      buffer,
      contentType: payload.contentType || 'application/octet-stream',
      config: appConfig,
    });

    return res.status(200).json({
      ok: true,
      objectPath: payload.objectPath,
      sizeBytes: buffer.length,
    });
  } catch (err) {
    console.error('[Local Upload Error]', err);
    return res.status(400).json({ error: err.message || 'Local upload failed.' });
  }
}
