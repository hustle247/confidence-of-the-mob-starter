import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { getAskFredConfig } from './config.js';
import { createSyntheticSeedData } from './fixtures.js';
import { calculateLocalStorageBytes } from './storage.js';

// -----------------------------------------------------------------------------
// Local Persistent JSON Store (Dev/Test Mode)
// -----------------------------------------------------------------------------
async function readLocalDb(config = getAskFredConfig()) {
  const dbPath = config.local.dbPath;
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  if (!fs.existsSync(dbPath)) {
    const seed = await createSyntheticSeedData(config);
    writeLocalDb(seed, config);
    return seed;
  }
  const raw = fs.readFileSync(dbPath, 'utf8');
  return JSON.parse(raw);
}

function writeLocalDb(data, config = getAskFredConfig()) {
  const dbPath = config.local.dbPath;
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  const tmpPath = `${dbPath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmpPath, dbPath);
}

// -----------------------------------------------------------------------------
// Supabase PostgREST Helper (Live Production Mode, Server-Side Service Role)
// -----------------------------------------------------------------------------
async function supabaseRequest(table, { method = 'GET', query = '', body = null, prefer = '' } = {}, config = getAskFredConfig()) {
  const url = `${config.supabase.url}/rest/v1/${table}${query ? `?${query}` : ''}`;
  const key = config.supabase.secretKey || config.supabase.serviceRoleKey;
  const headers = {
    apikey: key,
    'Content-Type': 'application/json',
  };
  // New sb_secret_* keys are non-JWT and must be passed ONLY in apikey;
  // legacy JWT service_role keys also require Authorization: Bearer.
  if (key && !key.startsWith('sb_')) {
    headers.Authorization = `Bearer ${key}`;
  }
  if (prefer) headers.Prefer = prefer;

  const res = await fetch(url, {
    method,
    headers,
    body: body !== null ? JSON.stringify(body) : undefined,
  });

  const rawText = await res.text();

  if (!res.ok) {
    throw new Error(
      `Supabase ${method} ${table} failed (${res.status} ${res.statusText}): ${rawText || '(empty error body)'}`
    );
  }

  // PostgREST returns 201 Created or 204 No Content with an empty body when Prefer: return=representation is omitted
  if (res.status === 204 || !rawText || !rawText.trim()) {
    return null;
  }

  try {
    return JSON.parse(rawText);
  } catch (parseErr) {
    throw new Error(
      `Supabase ${method} ${table} returned invalid JSON (${res.status}): ${rawText.slice(0, 200)}`
    );
  }
}

// -----------------------------------------------------------------------------
// Repository Methods
// -----------------------------------------------------------------------------
export async function getDashboardOverview(config = getAskFredConfig()) {
  if (config.providers.useSupabase) {
    const docs = await supabaseRequest('documents', {
      query: 'select=id,page_count,file_size_bytes,ocr_status,review_status,publication_status,indexing_status,is_duplicate,estimated_processing_cost_usd',
    }, config);
    const recentEvents = await supabaseRequest('processing_events', {
      query: 'select=*&order=created_at.desc&limit=20',
    }, config);
    const jobs = await supabaseRequest('processing_jobs', {
      query: 'select=status',
    }, config);
    return aggregateOverview({ docs, jobs, recentEvents, storageBytes: null, config });
  }

  const db = await readLocalDb(config);
  const storageBytes = await calculateLocalStorageBytes(config);
  const recentEvents = [...db.processing_events]
    .sort((a, b) => (b.created_at || '').localeCompare(a.created_at || ''))
    .slice(0, 20);

  return aggregateOverview({
    docs: db.documents,
    jobs: db.processing_jobs,
    recentEvents,
    storageBytes,
    config,
  });
}

function aggregateOverview({ docs, jobs, recentEvents, storageBytes, config }) {
  const totalDocuments = docs.length;
  const totalPages = docs.reduce((sum, d) => sum + (Number(d.page_count) || 0), 0);
  const totalIndexed = docs.filter((d) => d.indexing_status === 'indexed').length;
  const awaitingReview = docs.filter(
    (d) =>
      (d.review_status === 'pending_review' || d.review_status === 'needs_attention' || d.review_status === 'in_review') &&
      (d.ocr_status === 'completed' || d.ocr_status === 'native_extracted')
  ).length;
  const processingDocs = docs.filter((d) => d.ocr_status === 'processing' || d.ocr_status === 'pending').length;
  const failedDocs = docs.filter((d) => d.ocr_status === 'failed').length;
  const duplicateDocs = docs.filter((d) => Boolean(d.is_duplicate)).length;
  const publishedDocs = docs.filter((d) => d.publication_status === 'published').length;
  const privateDocs = docs.filter((d) => d.publication_status !== 'published').length;
  const estimatedAiCostUsd = docs.reduce(
    (sum, d) => sum + (Number(d.estimated_processing_cost_usd) || 0),
    0
  );
  const fileBytesFallback = docs.reduce((sum, d) => sum + (Number(d.file_size_bytes) || 0), 0);

  return {
    metrics: {
      totalDocuments,
      totalPages,
      totalIndexed,
      awaitingReview,
      processing: processingDocs,
      failed: failedDocs,
      duplicates: duplicateDocs,
      published: publishedDocs,
      private: privateDocs,
      storageBytes: storageBytes ?? fileBytesFallback,
      estimatedAiCostUsd: Number(estimatedAiCostUsd.toFixed(4)),
      activeJobs: jobs.filter((j) => j.status === 'queued' || j.status === 'running').length,
      failedJobs: jobs.filter((j) => j.status === 'failed').length,
    },
    recentActivity: recentEvents,
    system: {
      providerMode: config.providerMode,
      useSupabase: config.providers.useSupabase,
      useGcs: config.providers.useGcs,
      useDocumentAi: config.providers.useDocumentAi,
      useGemini: config.providers.useGemini,
      geminiPaidTierConfirmed: config.providers.geminiPaidTierConfirmed,
      publicPreviewEnabled: config.features.publicPreviewEnabled,
      models: {
        flash: config.gemini.modelFlash,
        fast: config.gemini.modelFast,
        pro: config.gemini.modelPro,
        embedding: config.gemini.embeddingModel,
      },
      thresholds: config.thresholds,
      limits: {
        maxFileSizeMb: config.limits.maxFileSizeMb,
        maxPages: config.limits.maxPages,
        dailySpendCapUsd: config.limits.dailySpendCapUsd,
      },
    },
  };
}

export async function listCollections(config = getAskFredConfig()) {
  if (config.providers.useSupabase) {
    return supabaseRequest('document_collections', { query: 'select=*&order=sort_order.asc,name.asc' }, config);
  }
  const db = await readLocalDb(config);
  return [...db.document_collections].sort((a, b) => (a.sort_order || 0) - (b.sort_order || 0));
}

export async function createCollection({ name, description = '', isPublic = false }, config = getAskFredConfig()) {
  const now = new Date().toISOString();
  const slug = String(name)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 64) || `collection-${Date.now()}`;

  const record = {
    id: crypto.randomUUID(),
    slug,
    name: String(name).trim(),
    description: String(description || '').trim(),
    is_public: Boolean(isPublic),
    sort_order: 100,
    created_at: now,
    updated_at: now,
  };

  if (config.providers.useSupabase) {
    const rows = await supabaseRequest('document_collections', {
      method: 'POST',
      body: record,
      prefer: 'return=representation',
    }, config);
    return rows[0];
  }

  const db = await readLocalDb(config);
  if (db.document_collections.some((c) => c.slug === record.slug)) {
    record.slug = `${record.slug}-${crypto.randomBytes(2).toString('hex')}`;
  }
  db.document_collections.push(record);
  writeLocalDb(db, config);
  return record;
}

export async function listDocuments(filters = {}, config = getAskFredConfig()) {
  if (config.providers.useSupabase) {
    const params = ['select=*', 'order=created_at.desc'];
    if (filters.publicationStatus) params.push(`publication_status=eq.${encodeURIComponent(filters.publicationStatus)}`);
    if (filters.reviewStatus) params.push(`review_status=eq.${encodeURIComponent(filters.reviewStatus)}`);
    if (filters.ocrStatus) params.push(`ocr_status=eq.${encodeURIComponent(filters.ocrStatus)}`);
    if (filters.documentType) params.push(`document_type=eq.${encodeURIComponent(filters.documentType)}`);
    if (filters.collectionId) params.push(`collection_id=eq.${encodeURIComponent(filters.collectionId)}`);
    if (filters.duplicatesOnly) params.push('is_duplicate=eq.true');
    const rows = await supabaseRequest('documents', { query: params.join('&') }, config);
    if (filters.q) {
      const q = filters.q.toLowerCase();
      return rows.filter(
        (d) =>
          (d.display_title || '').toLowerCase().includes(q) ||
          (d.original_filename || '').toLowerCase().includes(q) ||
          (d.description || '').toLowerCase().includes(q)
      );
    }
    return rows;
  }

  const db = await readLocalDb(config);
  let docs = [...db.documents];
  if (filters.publicationStatus) {
    docs = docs.filter((d) => d.publication_status === filters.publicationStatus);
  }
  if (filters.reviewStatus) {
    docs = docs.filter((d) => d.review_status === filters.reviewStatus);
  }
  if (filters.ocrStatus) {
    docs = docs.filter((d) => d.ocr_status === filters.ocrStatus);
  }
  if (filters.documentType) {
    docs = docs.filter((d) => d.document_type === filters.documentType);
  }
  if (filters.collectionId) {
    docs = docs.filter((d) => d.collection_id === filters.collectionId);
  }
  if (filters.duplicatesOnly) {
    docs = docs.filter((d) => Boolean(d.is_duplicate));
  }
  if (filters.q) {
    const q = filters.q.toLowerCase();
    docs = docs.filter(
      (d) =>
        (d.display_title || '').toLowerCase().includes(q) ||
        (d.original_filename || '').toLowerCase().includes(q) ||
        (d.description || '').toLowerCase().includes(q) ||
        (d.document_date_raw || '').toLowerCase().includes(q)
    );
  }
  docs.sort((a, b) => (b.created_at || '').localeCompare(a.created_at || ''));
  return docs;
}

export async function getDocumentById(documentId, config = getAskFredConfig()) {
  if (config.providers.useSupabase) {
    const docs = await supabaseRequest('documents', {
      query: `id=eq.${encodeURIComponent(documentId)}&limit=1`,
    }, config);
    const doc = docs[0];
    if (!doc) return null;
    const [pages, jobs, events, versions] = await Promise.all([
      supabaseRequest('document_pages', {
        query: `document_id=eq.${encodeURIComponent(documentId)}&order=page_number.asc`,
      }, config),
      supabaseRequest('processing_jobs', {
        query: `document_id=eq.${encodeURIComponent(documentId)}&order=created_at.desc`,
      }, config),
      supabaseRequest('processing_events', {
        query: `document_id=eq.${encodeURIComponent(documentId)}&order=created_at.desc&limit=50`,
      }, config),
      supabaseRequest('document_versions', {
        query: `document_id=eq.${encodeURIComponent(documentId)}&order=version_number.desc`,
      }, config),
    ]);
    return { document: doc, pages, jobs, events, versions };
  }

  const db = await readLocalDb(config);
  const doc = db.documents.find((d) => d.id === documentId);
  if (!doc) return null;
  const pages = db.document_pages
    .filter((p) => p.document_id === documentId)
    .sort((a, b) => a.page_number - b.page_number);
  const jobs = db.processing_jobs
    .filter((j) => j.document_id === documentId)
    .sort((a, b) => (b.created_at || '').localeCompare(a.created_at || ''));
  const events = db.processing_events
    .filter((e) => e.document_id === documentId)
    .sort((a, b) => (b.created_at || '').localeCompare(a.created_at || ''));
  const versions = db.document_versions
    .filter((v) => v.document_id === documentId)
    .sort((a, b) => b.version_number - a.version_number);

  return { document: doc, pages, jobs, events, versions };
}

export async function findDocumentByChecksum(sha256, excludeId = null, config = getAskFredConfig()) {
  if (!sha256 || sha256 === 'pending') return null;
  const completedStatuses = new Set(['completed', 'native_extracted']);
  if (config.providers.useSupabase) {
    // Only match originals that actually completed OCR/extraction — ignore stuck pending/failed rows
    const query = `sha256_checksum=eq.${encodeURIComponent(sha256)}&is_duplicate=eq.false&ocr_status=in.(completed,native_extracted)&order=created_at.asc&limit=5`;
    const rows = await supabaseRequest('documents', { query }, config);
    return (rows || []).find((d) => d.id !== excludeId) || null;
  }
  const db = await readLocalDb(config);
  return (
    db.documents.find(
      (d) =>
        d.sha256_checksum === sha256 &&
        !d.is_duplicate &&
        completedStatuses.has(d.ocr_status) &&
        d.id !== excludeId
    ) || null
  );
}

export async function deleteDocumentRecord(documentId, config = getAskFredConfig()) {
  if (config.providers.useSupabase) {
    await supabaseRequest(
      'documents',
      {
        method: 'DELETE',
        query: `id=eq.${encodeURIComponent(documentId)}`,
      },
      config
    );
    return true;
  }

  const db = await readLocalDb(config);
  const before = db.documents.length;
  db.documents = db.documents.filter((d) => d.id !== documentId);
  db.document_pages = db.document_pages.filter((p) => p.document_id !== documentId);
  db.processing_jobs = db.processing_jobs.filter((j) => j.document_id !== documentId);
  db.processing_events = db.processing_events.filter((e) => e.document_id !== documentId);
  db.document_versions = db.document_versions.filter((v) => v.document_id !== documentId);
  writeLocalDb(db, config);
  return db.documents.length < before;
}

export async function createDocumentRecord(doc, config = getAskFredConfig()) {
  const now = new Date().toISOString();
  const full = {
    id: doc.id || crypto.randomUUID(),
    original_filename: doc.original_filename,
    display_title: doc.display_title || doc.original_filename,
    description: doc.description || '',
    document_type: doc.document_type || 'other',
    source_classification: doc.source_classification || 'original_archive_document',
    collection_id: doc.collection_id || null,
    document_date_raw: doc.document_date_raw || null,
    document_date_start: doc.document_date_start || null,
    document_date_end: doc.document_date_end || null,
    date_precision: doc.date_precision || 'unknown',
    page_count: doc.page_count || 0,
    mime_type: doc.mime_type || 'application/octet-stream',
    file_extension: doc.file_extension || '.pdf',
    file_size_bytes: doc.file_size_bytes || 0,
    storage_bucket: doc.storage_bucket || config.gcp.privateBucket,
    storage_prefix: doc.storage_prefix,
    original_storage_path: doc.original_storage_path,
    public_storage_prefix: null,
    sha256_checksum: doc.sha256_checksum || 'pending',
    is_duplicate: Boolean(doc.is_duplicate),
    duplicate_of_document_id: doc.duplicate_of_document_id || null,
    ocr_status: doc.ocr_status || 'pending',
    ocr_confidence_avg: null,
    ocr_quality_metrics: {},
    review_status: 'pending_review',
    publication_status: 'private', // Always private by default
    indexing_status: 'not_indexed',
    access_level: 'private',
    provider_index_ids: {},
    extracted_metadata: doc.extracted_metadata || {},
    inferred_metadata: doc.inferred_metadata || {},
    approved_metadata: doc.approved_metadata || {},
    sensitivity_flags: [],
    redaction_applied: false,
    is_synthetic: Boolean(doc.is_synthetic),
    version_number: 1,
    estimated_processing_cost_usd: 0,
    uploaded_by: doc.uploaded_by || null,
    reviewed_by: null,
    reviewed_at: null,
    published_at: null,
    created_at: now,
    updated_at: now,
  };

  if (config.providers.useSupabase) {
    const rows = await supabaseRequest('documents', {
      method: 'POST',
      body: full,
      prefer: 'return=representation',
    }, config);
    return rows[0];
  }

  const db = await readLocalDb(config);
  db.documents.push(full);
  writeLocalDb(db, config);
  return full;
}

export async function updateDocumentRecord(documentId, patch, config = getAskFredConfig()) {
  const updatedPatch = { ...patch, updated_at: new Date().toISOString() };

  if (config.providers.useSupabase) {
    const rows = await supabaseRequest('documents', {
      method: 'PATCH',
      query: `id=eq.${encodeURIComponent(documentId)}`,
      body: updatedPatch,
      prefer: 'return=representation',
    }, config);
    return rows[0] || null;
  }

  const db = await readLocalDb(config);
  const idx = db.documents.findIndex((d) => d.id === documentId);
  if (idx === -1) return null;
  db.documents[idx] = { ...db.documents[idx], ...updatedPatch };
  writeLocalDb(db, config);
  return db.documents[idx];
}

export async function replaceDocumentPages(documentId, pages, config = getAskFredConfig()) {
  const now = new Date().toISOString();
  const normalized = pages.map((p, index) => ({
    id: p.id || crypto.randomUUID(),
    document_id: documentId,
    page_number: p.page_number || index + 1,
    storage_image_path: p.storage_image_path || null,
    public_image_path: p.public_image_path || null,
    width: p.width || null,
    height: p.height || null,
    rotation_degrees: p.rotation_degrees || 0,
    raw_ocr_text: p.raw_ocr_text || '',
    raw_ocr_json_path: p.raw_ocr_json_path || null,
    ocr_confidence: p.ocr_confidence ?? null,
    image_quality_score: p.image_quality_score ?? null,
    word_boxes: p.word_boxes || [],
    vision_review_required: Boolean(p.vision_review_required),
    vision_transcription_text: p.vision_transcription_text ?? null,
    vision_discrepancies: p.vision_discrepancies || [],
    approved_transcription: p.approved_transcription ?? p.raw_ocr_text ?? '',
    redactions: p.redactions || [],
    is_published: Boolean(p.is_published),
    created_at: p.created_at || now,
    updated_at: now,
  }));

  if (config.providers.useSupabase) {
    await supabaseRequest('document_pages', {
      method: 'DELETE',
      query: `document_id=eq.${encodeURIComponent(documentId)}`,
    }, config);
    if (normalized.length === 0) return [];
    return supabaseRequest('document_pages', {
      method: 'POST',
      body: normalized,
      prefer: 'return=representation',
    }, config);
  }

  const db = await readLocalDb(config);
  db.document_pages = db.document_pages.filter((p) => p.document_id !== documentId);
  db.document_pages.push(...normalized);
  writeLocalDb(db, config);
  return normalized;
}

export async function updateDocumentPage(pageId, patch, config = getAskFredConfig()) {
  const updatedPatch = { ...patch, updated_at: new Date().toISOString() };

  if (config.providers.useSupabase) {
    const rows = await supabaseRequest('document_pages', {
      method: 'PATCH',
      query: `id=eq.${encodeURIComponent(pageId)}`,
      body: updatedPatch,
      prefer: 'return=representation',
    }, config);
    return rows[0] || null;
  }

  const db = await readLocalDb(config);
  const idx = db.document_pages.findIndex((p) => p.id === pageId);
  if (idx === -1) return null;
  db.document_pages[idx] = { ...db.document_pages[idx], ...updatedPatch };
  writeLocalDb(db, config);
  return db.document_pages[idx];
}

export async function createDocumentVersion(versionRecord, config = getAskFredConfig()) {
  const full = {
    id: crypto.randomUUID(),
    ...versionRecord,
    created_at: new Date().toISOString(),
  };

  if (config.providers.useSupabase) {
    const rows = await supabaseRequest('document_versions', {
      method: 'POST',
      body: full,
      prefer: 'return=representation',
    }, config);
    return rows[0];
  }

  const db = await readLocalDb(config);
  db.document_versions.push(full);
  writeLocalDb(db, config);
  return full;
}

export async function createProcessingJob(job, config = getAskFredConfig()) {
  const now = new Date().toISOString();
  const full = {
    id: crypto.randomUUID(),
    document_id: job.document_id,
    idempotency_key: job.idempotency_key || `${job.job_type}:${job.document_id}:${Date.now()}`,
    job_type: job.job_type || 'full_ingest',
    status: job.status || 'queued',
    current_stage: job.current_stage || 'queued',
    attempt_count: job.attempt_count || 0,
    max_attempts: job.max_attempts || 3,
    next_retry_at: job.next_retry_at || null,
    last_error: null,
    worker_id: null,
    cost_estimate_usd: 0,
    payload: job.payload || {},
    result: {},
    started_at: null,
    completed_at: null,
    created_at: now,
    updated_at: now,
  };

  if (config.providers.useSupabase) {
    const existing = await supabaseRequest('processing_jobs', {
      query: `idempotency_key=eq.${encodeURIComponent(full.idempotency_key)}&limit=1`,
    }, config);
    if (existing[0]) return existing[0];
    const rows = await supabaseRequest('processing_jobs', {
      method: 'POST',
      body: full,
      prefer: 'return=representation',
    }, config);
    return rows[0];
  }

  const db = await readLocalDb(config);
  const existing = db.processing_jobs.find((j) => j.idempotency_key === full.idempotency_key);
  if (existing) return existing;
  db.processing_jobs.push(full);
  writeLocalDb(db, config);
  return full;
}

export async function getProcessingJobById(jobId, config = getAskFredConfig()) {
  if (config.providers.useSupabase) {
    const rows = await supabaseRequest('processing_jobs', {
      query: `id=eq.${encodeURIComponent(jobId)}&limit=1`,
    }, config);
    return rows[0] || null;
  }
  const db = await readLocalDb(config);
  return db.processing_jobs.find((j) => j.id === jobId) || null;
}

export async function listProcessingJobs(limit = 50, config = getAskFredConfig()) {
  if (config.providers.useSupabase) {
    return supabaseRequest('processing_jobs', {
      query: `select=*&order=created_at.desc&limit=${limit}`,
    }, config);
  }
  const db = await readLocalDb(config);
  return [...db.processing_jobs]
    .sort((a, b) => (b.created_at || '').localeCompare(a.created_at || ''))
    .slice(0, limit);
}

export async function updateProcessingJob(jobId, patch, config = getAskFredConfig()) {
  const updatedPatch = { ...patch, updated_at: new Date().toISOString() };
  if (config.providers.useSupabase) {
    const rows = await supabaseRequest('processing_jobs', {
      method: 'PATCH',
      query: `id=eq.${encodeURIComponent(jobId)}`,
      body: updatedPatch,
      prefer: 'return=representation',
    }, config);
    return rows[0] || null;
  }
  const db = await readLocalDb(config);
  const idx = db.processing_jobs.findIndex((j) => j.id === jobId);
  if (idx === -1) return null;
  db.processing_jobs[idx] = { ...db.processing_jobs[idx], ...updatedPatch };
  writeLocalDb(db, config);
  return db.processing_jobs[idx];
}

export async function appendProcessingEvent(event, config = getAskFredConfig()) {
  const full = {
    id: crypto.randomUUID(),
    job_id: event.job_id || null,
    document_id: event.document_id,
    stage: event.stage,
    level: event.level || 'info',
    message: event.message,
    details: event.details || {},
    created_at: new Date().toISOString(),
  };

  if (config.providers.useSupabase) {
    const rows = await supabaseRequest('processing_events', {
      method: 'POST',
      body: full,
      prefer: 'return=representation',
    }, config);
    return rows[0];
  }

  const db = await readLocalDb(config);
  db.processing_events.push(full);
  writeLocalDb(db, config);
  return full;
}

/**
 * Records extracted entity mentions WITHOUT auto-merging distinct people who share similar names.
 */
export async function recordExtractedEntities(documentId, extractedEntities = [], config = getAskFredConfig()) {
  if (!Array.isArray(extractedEntities) || extractedEntities.length === 0) return [];
  const now = new Date().toISOString();

  if (config.providers.useSupabase) {
    const created = [];
    for (const ent of extractedEntities) {
      const entityRow = await supabaseRequest('entities', {
        method: 'POST',
        body: {
          id: crypto.randomUUID(),
          entity_type: ent.entity_type,
          canonical_name: ent.name,
          description: '',
          is_verified: false,
          is_public: false,
          created_at: now,
          updated_at: now,
        },
        prefer: 'return=representation',
      }, config);
      if (entityRow[0]) {
        await supabaseRequest('entity_mentions', {
          method: 'POST',
          body: {
            id: crypto.randomUUID(),
            entity_id: entityRow[0].id,
            document_id: documentId,
            page_id: ent.page_id || null,
            mention_text: ent.name,
            provenance: ent.provenance || 'extracted',
            confidence: ent.confidence ?? 0.85,
            created_at: now,
          },
        }, config);
        created.push(entityRow[0]);
      }
    }
    return created;
  }

  const db = await readLocalDb(config);
  // Clear prior unverified extracted mentions for this document on reprocess
  db.entity_mentions = db.entity_mentions.filter(
    (m) => !(m.document_id === documentId && m.provenance === 'extracted')
  );

  const created = [];
  for (const ent of extractedEntities) {
    // Only reuse an existing entity on EXACT type + case-sensitive match within unmerged records;
    // never fuzzy-merge similar names automatically.
    let entity = db.entities.find(
      (e) => e.entity_type === ent.entity_type && e.canonical_name === ent.name && e.entity_type !== 'person'
    );
    if (!entity) {
      entity = {
        id: crypto.randomUUID(),
        entity_type: ent.entity_type,
        canonical_name: ent.name,
        description: '',
        is_verified: false,
        is_public: false,
        created_at: now,
        updated_at: now,
      };
      db.entities.push(entity);
    }
    db.entity_mentions.push({
      id: crypto.randomUUID(),
      entity_id: entity.id,
      document_id: documentId,
      page_id: ent.page_id || null,
      mention_text: ent.name,
      provenance: ent.provenance || 'extracted',
      confidence: ent.confidence ?? 0.85,
      created_at: now,
    });
    created.push(entity);
  }
  writeLocalDb(db, config);
  return created;
}

export async function appendAuditLog(entry, config = getAskFredConfig()) {
  const full = {
    id: crypto.randomUUID(),
    actor_email: entry.actor_email || 'unknown',
    action: entry.action,
    resource_type: entry.resource_type || 'document',
    resource_id: entry.resource_id || null,
    details: entry.details || {},
    ip_address: entry.ip_address || null,
    created_at: new Date().toISOString(),
  };

  if (config.providers.useSupabase) {
    await supabaseRequest('audit_logs', { method: 'POST', body: full }, config);
    return full;
  }

  const db = await readLocalDb(config);
  db.audit_logs.push(full);
  writeLocalDb(db, config);
  return full;
}

export async function getFullArchiveSnapshot(config = getAskFredConfig()) {
  if (config.providers.useSupabase) {
    const [documents, document_pages, document_collections, entities, entity_aliases, entity_mentions, document_versions] =
      await Promise.all([
        supabaseRequest('documents', { query: 'select=*' }, config),
        supabaseRequest('document_pages', { query: 'select=*' }, config),
        supabaseRequest('document_collections', { query: 'select=*' }, config),
        supabaseRequest('entities', { query: 'select=*' }, config),
        supabaseRequest('entity_aliases', { query: 'select=*' }, config),
        supabaseRequest('entity_mentions', { query: 'select=*' }, config),
        supabaseRequest('document_versions', { query: 'select=*' }, config),
      ]);
    return {
      documents,
      document_pages,
      document_collections,
      entities,
      entity_aliases,
      entity_mentions,
      document_versions,
    };
  }
  return readLocalDb(config);
}

// -----------------------------------------------------------------------------
// Phase 2 Repository Helpers: Index Records, Usage Events, Approved Corpus
// -----------------------------------------------------------------------------
export async function listSearchIndexRecords(documentId = null, config = getAskFredConfig()) {
  if (config.providers.useSupabase) {
    const query = documentId
      ? `document_id=eq.${encodeURIComponent(documentId)}&order=created_at.desc`
      : 'select=*&order=created_at.desc&limit=200';
    return supabaseRequest('search_index_records', { query }, config);
  }
  const db = await readLocalDb(config);
  const records = Array.isArray(db.search_index_records) ? [...db.search_index_records] : [];
  const filtered = documentId ? records.filter((r) => r.document_id === documentId) : records;
  return filtered.sort((a, b) => (b.created_at || '').localeCompare(a.created_at || ''));
}

export async function createSearchIndexRecord(record, config = getAskFredConfig()) {
  const now = new Date().toISOString();
  const full = {
    id: crypto.randomUUID(),
    document_id: record.document_id,
    provider: record.provider || 'gemini_file_search',
    store_id: record.store_id,
    provider_document_id: record.provider_document_id || null,
    provider_operation_name: record.provider_operation_name || null,
    version_indexed: record.version_indexed || 1,
    status: record.status || 'pending',
    token_count_estimate: record.token_count_estimate || 0,
    cost_estimate_usd: record.cost_estimate_usd || 0,
    last_error: record.last_error || null,
    indexed_at: record.indexed_at || null,
    removed_at: record.removed_at || null,
    created_at: now,
    updated_at: now,
  };

  if (config.providers.useSupabase) {
    const rows = await supabaseRequest('search_index_records', {
      method: 'POST',
      body: full,
      prefer: 'return=representation',
    }, config);
    return rows[0];
  }

  const db = await readLocalDb(config);
  if (!Array.isArray(db.search_index_records)) db.search_index_records = [];
  db.search_index_records.push(full);
  writeLocalDb(db, config);
  return full;
}

export async function updateSearchIndexRecord(recordId, patch, config = getAskFredConfig()) {
  const updatedPatch = { ...patch, updated_at: new Date().toISOString() };
  if (config.providers.useSupabase) {
    const rows = await supabaseRequest('search_index_records', {
      method: 'PATCH',
      query: `id=eq.${encodeURIComponent(recordId)}`,
      body: updatedPatch,
      prefer: 'return=representation',
    }, config);
    return rows[0] || null;
  }

  const db = await readLocalDb(config);
  if (!Array.isArray(db.search_index_records)) return null;
  const idx = db.search_index_records.findIndex((r) => r.id === recordId);
  if (idx === -1) return null;
  db.search_index_records[idx] = { ...db.search_index_records[idx], ...updatedPatch };
  writeLocalDb(db, config);
  return db.search_index_records[idx];
}

export async function appendUsageEvent(event, config = getAskFredConfig()) {
  const full = {
    id: crypto.randomUUID(),
    event_type: event.event_type || 'qa_query',
    provider: event.provider || 'mock',
    model: event.model || null,
    visitor_hash: event.visitor_hash || null,
    user_id: event.user_id || null,
    document_id: event.document_id || null,
    input_tokens: Number(event.input_tokens) || 0,
    output_tokens: Number(event.output_tokens) || 0,
    estimated_cost_usd: Number(event.estimated_cost_usd) || 0,
    latency_ms: event.latency_ms ?? null,
    status: event.status || 'ok',
    metadata: event.metadata || {},
    created_at: new Date().toISOString(),
  };

  if (config.providers.useSupabase) {
    const rows = await supabaseRequest('usage_events', {
      method: 'POST',
      body: full,
      prefer: 'return=representation',
    }, config);
    return rows[0];
  }

  const db = await readLocalDb(config);
  if (!Array.isArray(db.usage_events)) db.usage_events = [];
  db.usage_events.push(full);
  // Keep local dev log bounded to most recent 2,000 events
  if (db.usage_events.length > 2000) {
    db.usage_events = db.usage_events.slice(-2000);
  }
  writeLocalDb(db, config);
  return full;
}

export async function listUsageEventsSince(sinceIso, config = getAskFredConfig()) {
  if (config.providers.useSupabase) {
    return supabaseRequest('usage_events', {
      query: `select=*&created_at=gte.${encodeURIComponent(sinceIso)}&order=created_at.desc&limit=500`,
    }, config);
  }
  const db = await readLocalDb(config);
  const events = Array.isArray(db.usage_events) ? db.usage_events : [];
  return events
    .filter((e) => (e.created_at || '') >= sinceIso)
    .sort((a, b) => (b.created_at || '').localeCompare(a.created_at || ''));
}

/**
 * Returns ONLY approved, published documents and their published pages.
 * In live production mode, synthetic test fixtures are strictly excluded.
 */
export async function listApprovedPublishedCorpus({ allowSynthetic = false } = {}, config = getAskFredConfig()) {
  const includeSynthetic = allowSynthetic || config.providerMode === 'mock';

  if (config.providers.useSupabase) {
    const syntheticFilter = includeSynthetic ? '' : '&is_synthetic=eq.false';
    const docs = await supabaseRequest('documents', {
      query: `publication_status=eq.published&review_status=eq.approved&access_level=eq.public${syntheticFilter}&order=document_date_start.asc`,
    }, config);
    if (docs.length === 0) return [];
    const docIds = docs.map((d) => d.id);
    const pages = await supabaseRequest('document_pages', {
      query: `is_published=eq.true&document_id=in.(${docIds.join(',')})&order=page_number.asc`,
    }, config);
    const pagesByDoc = new Map();
    for (const p of pages) {
      if (!pagesByDoc.has(p.document_id)) pagesByDoc.set(p.document_id, []);
      pagesByDoc.get(p.document_id).push(p);
    }
    return docs.map((d) => ({ document: d, pages: pagesByDoc.get(d.id) || [] }));
  }

  const db = await readLocalDb(config);
  const docs = db.documents.filter(
    (d) =>
      d.publication_status === 'published' &&
      d.review_status === 'approved' &&
      d.access_level === 'public' &&
      (includeSynthetic || !d.is_synthetic)
  );

  return docs.map((d) => ({
    document: d,
    pages: db.document_pages
      .filter((p) => p.document_id === d.id && p.is_published)
      .sort((a, b) => a.page_number - b.page_number),
  }));
}

/**
 * Fetches a single approved, published, public document and its published pages ONLY.
 * Strictly strips raw_ocr_text, vision_transcription_text, and private storage paths.
 */
export async function getPublicApprovedDocument(
  documentId,
  { allowSynthetic = false } = {},
  config = getAskFredConfig()
) {
  const corpus = await listApprovedPublishedCorpus({ allowSynthetic }, config);
  const match = corpus.find((entry) => entry.document.id === documentId);
  if (!match) return null;

  const doc = match.document;
  return {
    document: {
      id: doc.id,
      display_title: doc.display_title,
      description: doc.description || '',
      document_type: doc.document_type,
      source_classification: doc.source_classification,
      collection_id: doc.collection_id,
      document_date_raw: doc.document_date_raw,
      document_date_start: doc.document_date_start,
      document_date_end: doc.document_date_end,
      date_precision: doc.date_precision,
      page_count: match.pages.length,
      approved_metadata: doc.approved_metadata || {},
      redaction_applied: Boolean(doc.redaction_applied),
      is_synthetic: Boolean(doc.is_synthetic),
      published_at: doc.published_at,
    },
    pages: match.pages.map((p) => ({
      id: p.id,
      page_number: p.page_number,
      public_image_path: p.public_image_path || null,
      approved_transcription: p.approved_transcription || '',
      redacted: Array.isArray(p.redactions) && p.redactions.length > 0,
    })),
  };
}

export async function appendUserFeedback(feedback, config = getAskFredConfig()) {
  const full = {
    id: crypto.randomUUID(),
    message_id: feedback.message_id || null,
    rating: feedback.rating || 'helpful',
    comment: String(feedback.comment || '').slice(0, 1000),
    visitor_hash: feedback.visitor_hash || null,
    question: String(feedback.question || '').slice(0, 500),
    created_at: new Date().toISOString(),
  };

  if (config.providers.useSupabase) {
    // Only persist to Supabase when message_id UUID is provided
    if (full.message_id) {
      await supabaseRequest('user_feedback', {
        method: 'POST',
        body: {
          id: full.id,
          message_id: full.message_id,
          rating: full.rating,
          comment: full.comment,
          visitor_hash: full.visitor_hash,
        },
      }, config);
    }
    return full;
  }

  const db = await readLocalDb(config);
  if (!Array.isArray(db.user_feedback)) db.user_feedback = [];
  db.user_feedback.push(full);
  writeLocalDb(db, config);
  return full;
}
