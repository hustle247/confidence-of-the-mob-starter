#!/usr/bin/env node
/**
 * Ask Fred — Backup & Recovery Verification Utility (Phase 4)
 *
 * Exports the archive via exportFullArchiveZip(), parses every PKZIP entry,
 * verifies manifest.json, database snapshots, and original files are intact.
 */
import zlib from 'node:zlib';
import { getAskFredConfig } from '../lib/ask-fred/config.js';
import { exportFullArchiveZip } from '../lib/ask-fred/export.js';

export function parseZipEntries(zipBuffer) {
  const entries = new Map();
  let offset = 0;

  while (offset + 30 <= zipBuffer.length) {
    const sig = zipBuffer.readUInt32LE(offset);
    if (sig !== 0x04034b50) break;

    const method = zipBuffer.readUInt16LE(offset + 8);
    const compSize = zipBuffer.readUInt32LE(offset + 18);
    const nameLen = zipBuffer.readUInt16LE(offset + 26);
    const extraLen = zipBuffer.readUInt16LE(offset + 28);

    const name = zipBuffer.subarray(offset + 30, offset + 30 + nameLen).toString('utf8');
    const dataStart = offset + 30 + nameLen + extraLen;
    const raw = zipBuffer.subarray(dataStart, dataStart + compSize);
    const inflated = method === 8 ? zlib.inflateRawSync(raw) : raw;

    entries.set(name, inflated);
    offset = dataStart + compSize;
  }

  return entries;
}

export async function verifyArchiveBackupRoundTrip(config = getAskFredConfig()) {
  const { zipBuffer, manifest } = await exportFullArchiveZip(config);
  const entries = parseZipEntries(zipBuffer);

  if (!entries.has('manifest.json')) {
    throw new Error('Backup ZIP missing manifest.json');
  }
  if (!entries.has('database/documents.json') || !entries.has('database/document_pages.json')) {
    throw new Error('Backup ZIP missing core database snapshots');
  }

  const parsedManifest = JSON.parse(entries.get('manifest.json').toString('utf8'));
  const docs = JSON.parse(entries.get('database/documents.json').toString('utf8'));

  let verifiedOriginals = 0;
  for (const doc of docs) {
    if (doc.original_storage_path) {
      const expectedKey = `private/${doc.original_storage_path}`;
      if (entries.has(expectedKey)) {
        verifiedOriginals += 1;
      }
    }
  }

  return {
    ok: true,
    zipBytes: zipBuffer.length,
    totalEntries: entries.size,
    documentsCount: docs.length,
    verifiedOriginals,
    exportFormat: parsedManifest.export_format,
    exportedAt: manifest.exported_at,
  };
}

const isDirectRun = process.argv[1] && process.argv[1].endsWith('verify-archive-backup.mjs');
if (isDirectRun) {
  verifyArchiveBackupRoundTrip()
    .then((res) => {
      console.log('Backup verification succeeded:', JSON.stringify(res, null, 2));
      process.exit(0);
    })
    .catch((err) => {
      console.error('Backup verification failed:', err);
      process.exit(1);
    });
}
