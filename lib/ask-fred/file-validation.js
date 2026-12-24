import crypto from 'crypto';
import path from 'path';
import { ALLOWED_EXTENSIONS, EXTENSION_TO_MIME } from './constants.js';
import { getAskFredConfig } from './config.js';

export function computeSha256(buffer) {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

export function getNormalizedExtension(filename = '') {
  return path.extname(String(filename).trim()).toLowerCase();
}

export function sanitizeOriginalFilename(filename = '') {
  // Keep readable original name while stripping path traversal / control characters
  const base = path.basename(String(filename || 'untitled')).replace(/[\x00-\x1f\x7f]/g, '');
  return base.slice(0, 240) || 'untitled';
}

export function validateUploadMetadata({ filename, fileSizeBytes, mimeType }) {
  const config = getAskFredConfig();
  const cleanName = sanitizeOriginalFilename(filename);
  const ext = getNormalizedExtension(cleanName);

  if (!ALLOWED_EXTENSIONS.includes(ext)) {
    return {
      ok: false,
      error: `Unsupported file type "${ext || 'unknown'}". Allowed formats: ${ALLOWED_EXTENSIONS.join(', ')}.`,
    };
  }

  const size = Number(fileSizeBytes);
  if (!Number.isFinite(size) || size <= 0) {
    return { ok: false, error: 'File appears empty or has an invalid size.' };
  }

  if (size > config.limits.maxFileSizeBytes) {
    return {
      ok: false,
      error: `File exceeds the ${config.limits.maxFileSizeMb} MB limit (${(size / (1024 * 1024)).toFixed(1)} MB).`,
    };
  }

  return {
    ok: true,
    cleanFilename: cleanName,
    extension: ext,
    expectedMimeType: EXTENSION_TO_MIME[ext] || mimeType || 'application/octet-stream',
    fileSizeBytes: size,
  };
}

/**
 * Inspect actual magic bytes (header signature) rather than trusting browser MIME or extension.
 */
export function detectFileSignature(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
    return { detectedType: 'empty', mimeType: null };
  }

  // PDF: %PDF-
  if (buffer.length >= 5 && buffer.subarray(0, 5).toString('ascii') === '%PDF-') {
    return { detectedType: 'pdf', mimeType: 'application/pdf' };
  }

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buffer.length >= 8 &&
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    return { detectedType: 'png', mimeType: 'image/png' };
  }

  // JPEG: FF D8 FF
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return { detectedType: 'jpeg', mimeType: 'image/jpeg' };
  }

  // TIFF: II*\0 (little-endian) or MM\0* (big-endian)
  if (
    buffer.length >= 4 &&
    ((buffer[0] === 0x49 && buffer[1] === 0x49 && buffer[2] === 0x2a && buffer[3] === 0x00) ||
      (buffer[0] === 0x4d && buffer[1] === 0x4d && buffer[2] === 0x00 && buffer[3] === 0x2a))
  ) {
    return { detectedType: 'tiff', mimeType: 'image/tiff' };
  }

  // ZIP / OOXML (DOCX): PK\x03\x04
  if (
    buffer.length >= 4 &&
    buffer[0] === 0x50 &&
    buffer[1] === 0x4b &&
    buffer[2] === 0x03 &&
    buffer[3] === 0x04
  ) {
    const asciiScan = buffer.subarray(0, Math.min(buffer.length, 65536)).toString('latin1');
    if (asciiScan.includes('word/') || asciiScan.includes('[Content_Types].xml')) {
      return {
        detectedType: 'docx',
        mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      };
    }
    return { detectedType: 'zip', mimeType: 'application/zip' };
  }

  // Check if valid UTF-8 plain text / Markdown (no NUL bytes, low control-char ratio)
  const sample = buffer.subarray(0, Math.min(buffer.length, 4096));
  let hasNullByte = false;
  let suspiciousControls = 0;
  for (let i = 0; i < sample.length; i += 1) {
    const b = sample[i];
    if (b === 0x00) {
      hasNullByte = true;
      break;
    }
    if (b < 0x09 || (b > 0x0d && b < 0x20)) {
      suspiciousControls += 1;
    }
  }

  if (!hasNullByte && suspiciousControls / sample.length < 0.02) {
    return { detectedType: 'text', mimeType: 'text/plain' };
  }

  return { detectedType: 'unknown_binary', mimeType: 'application/octet-stream' };
}

export function validateFileContent(buffer, expectedExtension) {
  const config = getAskFredConfig();
  const ext = expectedExtension.toLowerCase();

  if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
    return { ok: false, error: 'Uploaded file is empty.' };
  }

  if (buffer.length > config.limits.maxFileSizeBytes) {
    return {
      ok: false,
      error: `Uploaded file exceeds ${config.limits.maxFileSizeMb} MB limit.`,
    };
  }

  const sig = detectFileSignature(buffer);
  const allowedByExt = {
    '.pdf': ['pdf'],
    '.jpg': ['jpeg'],
    '.jpeg': ['jpeg'],
    '.png': ['png'],
    '.tif': ['tiff'],
    '.tiff': ['tiff'],
    '.docx': ['docx'],
    '.txt': ['text'],
    '.md': ['text'],
  };

  const validDetected = allowedByExt[ext] || [];
  if (!validDetected.includes(sig.detectedType)) {
    return {
      ok: false,
      error: `File content mismatch: extension "${ext}" does not match detected content signature "${sig.detectedType}".`,
    };
  }

  return {
    ok: true,
    detectedType: sig.detectedType,
    mimeType: ext === '.md' ? 'text/markdown' : sig.mimeType,
    sha256: computeSha256(buffer),
    sizeBytes: buffer.length,
  };
}
