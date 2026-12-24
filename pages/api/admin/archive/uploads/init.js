import crypto from 'crypto';
import { requireAdmin } from '../../../../../lib/ask-fred/auth.js';
import { getAskFredConfig } from '../../../../../lib/ask-fred/config.js';
import { DOCUMENT_TYPE_VALUES, SOURCE_CLASSIFICATION_VALUES } from '../../../../../lib/ask-fred/constants.js';
import {
  appendAuditLog,
  createDocumentRecord,
  findDocumentByChecksum,
} from '../../../../../lib/ask-fred/db.js';
import { validateUploadMetadata } from '../../../../../lib/ask-fred/file-validation.js';
import { createSignedUploadUrl, getArchivePaths } from '../../../../../lib/ask-fred/storage.js';

export default async function handler(req, res) {
  const session = requireAdmin(req, res);
  if (!session) return;

  if (req.method !== 'POST') {
    res.setHeader('Allow', ['POST']);
    return res.status(405).json({ error: 'Method Not Allowed' });
  }

  try {
    const config = getAskFredConfig();
    const {
      filename,
      fileSizeBytes,
      mimeType,
      sha256Checksum,
      documentType,
      sourceClassification,
      collectionId,
      displayTitle,
      description,
      documentDateRaw,
    } = req.body || {};

    const metaCheck = validateUploadMetadata({ filename, fileSizeBytes, mimeType });
    if (!metaCheck.ok) {
      return res.status(400).json({ error: metaCheck.error });
    }

    // Optional early duplicate warning if client computed SHA-256 before upload
    let duplicateMatch = null;
    if (sha256Checksum && /^[a-f0-9]{64}$/i.test(sha256Checksum)) {
      duplicateMatch = await findDocumentByChecksum(sha256Checksum.toLowerCase());
    }

    const documentId = crypto.randomUUID();
    const paths = getArchivePaths(documentId, metaCheck.extension);

    const safeDocType =
      documentType && DOCUMENT_TYPE_VALUES.has(documentType) ? documentType : 'other';
    const safeSourceClass =
      sourceClassification && SOURCE_CLASSIFICATION_VALUES.has(sourceClassification)
        ? sourceClassification
        : 'original_archive_document';

    const document = await createDocumentRecord({
      id: documentId,
      original_filename: metaCheck.cleanFilename,
      display_title:
        displayTitle && String(displayTitle).trim()
          ? String(displayTitle).trim()
          : metaCheck.cleanFilename,
      description: String(description || '').trim(),
      document_type: safeDocType,
      source_classification: safeSourceClass,
      collection_id: collectionId || null,
      document_date_raw: documentDateRaw ? String(documentDateRaw).trim() : null,
      mime_type: metaCheck.expectedMimeType,
      file_extension: metaCheck.extension,
      file_size_bytes: metaCheck.fileSizeBytes,
      storage_bucket: config.providers.useGcs ? config.gcp.privateBucket : 'local-archive-private',
      storage_prefix: paths.prefix,
      original_storage_path: paths.original,
      sha256_checksum: sha256Checksum ? sha256Checksum.toLowerCase() : 'pending',
      is_duplicate: Boolean(duplicateMatch),
      duplicate_of_document_id: duplicateMatch ? duplicateMatch.id : null,
      ocr_status: 'pending',
      is_synthetic: config.providerMode === 'mock',
      uploaded_by: session.email,
    });

    const uploadTarget = await createSignedUploadUrl({
      documentId,
      objectPath: paths.original,
      contentType: metaCheck.expectedMimeType,
      maxBytes: config.limits.maxFileSizeBytes,
      config,
    });

    await appendAuditLog({
      actor_email: session.email,
      action: 'upload.initialized',
      resource_type: 'document',
      resource_id: documentId,
      details: {
        original_filename: metaCheck.cleanFilename,
        file_size_bytes: metaCheck.fileSizeBytes,
        duplicate_detected_early: Boolean(duplicateMatch),
      },
    });

    return res.status(201).json({
      document,
      upload: uploadTarget,
      duplicateWarning: duplicateMatch
        ? {
            id: duplicateMatch.id,
            display_title: duplicateMatch.display_title,
            original_filename: duplicateMatch.original_filename,
          }
        : null,
    });
  } catch (err) {
    console.error('[Upload Init Error]', err);
    return res.status(500).json({ error: err.message || 'Failed to initialize upload.' });
  }
}
