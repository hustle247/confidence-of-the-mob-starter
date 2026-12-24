import zlib from 'zlib';
import { getAskFredConfig } from './config.js';
import { getFullArchiveSnapshot } from './db.js';
import { listObjectsByPrefix, readObject } from './storage.js';

// -----------------------------------------------------------------------------
// Standard CRC-32 & Minimal Pure-Node PKZIP Builder (Zero External Dependencies)
// -----------------------------------------------------------------------------
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let c = i;
    for (let k = 0; k < 8; k += 1) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(buffer) {
  let crc = 0xffffffff;
  for (let i = 0; i < buffer.length; i += 1) {
    crc = CRC_TABLE[(crc ^ buffer[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

export function buildZipBuffer(entries = []) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name.replace(/^\/+/, ''), 'utf8');
    const rawBuf = Buffer.isBuffer(entry.data) ? entry.data : Buffer.from(String(entry.data), 'utf8');
    const compressedBuf = zlib.deflateRawSync(rawBuf);
    const crc = crc32(rawBuf);

    // Local file header (30 bytes + name)
    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0); // signature
    localHeader.writeUInt16LE(20, 4); // version needed
    localHeader.writeUInt16LE(0, 6); // flags
    localHeader.writeUInt16LE(8, 8); // deflate
    localHeader.writeUInt16LE(0, 10); // mod time
    localHeader.writeUInt16LE(0, 12); // mod date
    localHeader.writeUInt32LE(crc, 14);
    localHeader.writeUInt32LE(compressedBuf.length, 18);
    localHeader.writeUInt32LE(rawBuf.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28); // extra len

    localParts.push(localHeader, nameBuf, compressedBuf);

    // Central directory header (46 bytes + name)
    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(20, 4); // version made by
    centralHeader.writeUInt16LE(20, 6); // version needed
    centralHeader.writeUInt16LE(0, 8); // flags
    centralHeader.writeUInt16LE(8, 10); // deflate
    centralHeader.writeUInt16LE(0, 12); // mod time
    centralHeader.writeUInt16LE(0, 14); // mod date
    centralHeader.writeUInt32LE(crc, 16);
    centralHeader.writeUInt32LE(compressedBuf.length, 20);
    centralHeader.writeUInt32LE(rawBuf.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30); // extra len
    centralHeader.writeUInt16LE(0, 32); // comment len
    centralHeader.writeUInt16LE(0, 34); // disk start
    centralHeader.writeUInt16LE(0, 36); // internal attrs
    centralHeader.writeUInt32LE(0, 38); // external attrs
    centralHeader.writeUInt32LE(offset, 42); // relative offset

    centralParts.push(centralHeader, nameBuf);
    offset += localHeader.length + nameBuf.length + compressedBuf.length;
  }

  const centralBuffer = Buffer.concat(centralParts);
  const endRecord = Buffer.alloc(22);
  endRecord.writeUInt32LE(0x06054b50, 0); // EOCD signature
  endRecord.writeUInt16LE(0, 4); // disk num
  endRecord.writeUInt16LE(0, 6); // start disk
  endRecord.writeUInt16LE(entries.length, 8);
  endRecord.writeUInt16LE(entries.length, 10);
  endRecord.writeUInt32LE(centralBuffer.length, 12);
  endRecord.writeUInt32LE(offset, 16);
  endRecord.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralBuffer, endRecord]);
}

/**
 * Exports the entire archive (all originals, raw OCR, reviewed text, structured metadata,
 * collections, entities, versions) as a vendor-independent portable ZIP bundle.
 */
export async function exportFullArchiveZip(config = getAskFredConfig()) {
  const snapshot = await getFullArchiveSnapshot(config);
  const entries = [];

  const manifest = {
    export_format: 'ask-fred-portable-archive-v1',
    exported_at: new Date().toISOString(),
    provider_mode: config.providerMode,
    counts: {
      documents: snapshot.documents.length,
      pages: snapshot.document_pages.length,
      collections: snapshot.document_collections.length,
      entities: snapshot.entities.length,
      versions: snapshot.document_versions.length,
    },
  };

  entries.push({ name: 'manifest.json', data: JSON.stringify(manifest, null, 2) });
  entries.push({ name: 'database/documents.json', data: JSON.stringify(snapshot.documents, null, 2) });
  entries.push({ name: 'database/document_pages.json', data: JSON.stringify(snapshot.document_pages, null, 2) });
  entries.push({ name: 'database/document_collections.json', data: JSON.stringify(snapshot.document_collections, null, 2) });
  entries.push({ name: 'database/entities.json', data: JSON.stringify(snapshot.entities, null, 2) });
  entries.push({ name: 'database/entity_mentions.json', data: JSON.stringify(snapshot.entity_mentions, null, 2) });
  entries.push({ name: 'database/document_versions.json', data: JSON.stringify(snapshot.document_versions, null, 2) });

  // Include all private original, OCR, reviewed, and metadata files
  const privateFiles = await listObjectsByPrefix({
    prefix: 'archive/',
    visibility: 'private',
    config,
  });

  for (const item of privateFiles) {
    const content = await readObject({
      objectPath: item.objectPath,
      visibility: 'private',
      config,
    });
    if (content) {
      entries.push({ name: `private/${item.objectPath}`, data: content });
    }
  }

  // Include approved public derivatives separately
  const publicFiles = await listObjectsByPrefix({
    prefix: 'archive/',
    visibility: 'public',
    config,
  });

  for (const item of publicFiles) {
    const content = await readObject({
      objectPath: item.objectPath,
      visibility: 'public',
      config,
    });
    if (content) {
      entries.push({ name: `public/${item.objectPath}`, data: content });
    }
  }

  const zipBuffer = buildZipBuffer(entries);
  return {
    zipBuffer,
    manifest,
    entryCount: entries.length,
  };
}
