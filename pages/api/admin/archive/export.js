import { requireAdmin } from '../../../../lib/ask-fred/auth.js';
import { appendAuditLog } from '../../../../lib/ask-fred/db.js';
import { exportFullArchiveZip } from '../../../../lib/ask-fred/export.js';

export default async function handler(req, res) {
  const session = requireAdmin(req, res);
  if (!session) return;

  if (req.method !== 'GET') {
    res.setHeader('Allow', ['GET']);
    return res.status(405).json({ error: 'Method Not Allowed' });
  }

  try {
    const { zipBuffer, manifest, entryCount } = await exportFullArchiveZip();
    const stamp = new Date().toISOString().slice(0, 10);

    await appendAuditLog({
      actor_email: session.email,
      action: 'archive.export_zip',
      resource_type: 'archive',
      details: { entryCount, documents: manifest.counts.documents, bytes: zipBuffer.length },
    });

    res.setHeader('Content-Type', 'application/zip');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="ask-fred-archive-export-${stamp}.zip"`
    );
    res.setHeader('Content-Length', String(zipBuffer.length));
    return res.status(200).send(zipBuffer);
  } catch (err) {
    console.error('[Archive Export Error]', err);
    return res.status(500).json({ error: 'Failed to export archive.' });
  }
}
