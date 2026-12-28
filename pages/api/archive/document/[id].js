import { getAdminSessionFromRequest } from '../../../../lib/ask-fred/auth.js';
import { getAskFredConfig } from '../../../../lib/ask-fred/config.js';
import { getPublicApprovedDocument } from '../../../../lib/ask-fred/db.js';
import { createSignedReadUrl, signLocalStorageToken } from '../../../../lib/ask-fred/storage.js';

export default async function handler(req, res) {
  if (req.method !== 'GET') {
    res.setHeader('Allow', ['GET']);
    return res.status(405).json({ error: 'Method Not Allowed' });
  }

  const config = getAskFredConfig();
  const adminSession = getAdminSessionFromRequest(req, config);
  const isAdmin = Boolean(adminSession);

  if (!config.features.publicPreviewEnabled && !isAdmin) {
    return res.status(403).json({
      error: 'The Ask Fred document viewer is currently in private preview.',
      previewLocked: true,
    });
  }

  const { id } = req.query;
  if (!id || typeof id !== 'string') {
    return res.status(400).json({ error: 'Document ID is required.' });
  }

  try {
    const result = await getPublicApprovedDocument(
      id,
      { allowSynthetic: config.providerMode === 'mock' },
      config
    );

    if (!result) {
      return res.status(404).json({ error: 'Approved public document not found.' });
    }

    // Issue short-lived signed URLs for APPROVED PUBLIC scan derivatives ONLY
    let approvedPdfUrl = null;
    const pagesWithUrls = await Promise.all(
      result.pages.map(async (page) => {
        let imageUrl = null;
        const pubPath = page.public_image_path || '';
        const isPdfAsset = pubPath.toLowerCase().endsWith('.pdf');

        if (pubPath) {
          let signed = null;
          if (config.providers.useGcs) {
            signed = await createSignedReadUrl({
              objectPath: pubPath,
              visibility: 'public',
              expiresInSeconds: 300,
              config,
            });
          } else {
            const token = signLocalStorageToken(
              { action: 'public_read', objectPath: pubPath, visibility: 'public' },
              300,
              config
            );
            signed = `/api/archive/file?token=${encodeURIComponent(token)}`;
          }

          if (isPdfAsset) {
            if (!approvedPdfUrl) approvedPdfUrl = signed;
          } else {
            imageUrl = signed;
          }
        }
        return {
          id: page.id,
          page_number: page.page_number,
          approved_transcription: page.approved_transcription,
          redacted: page.redacted,
          image_url: imageUrl,
        };
      })
    );

    res.setHeader('Cache-Control', 'no-store');
    return res.status(200).json({
      document: {
        ...result.document,
        approved_pdf_url: approvedPdfUrl,
      },
      pages: pagesWithUrls,
    });
  } catch (err) {
    console.error('[Public Document Viewer API Error]', err);
    return res.status(500).json({ error: 'Failed to load document.' });
  }
}
