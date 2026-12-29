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
    // Insert in batches of 25 pages so large 150-500 page PDFs never exceed PostgREST payload limits
    const inserted = [];
    const BATCH_SIZE = 25;
    for (let i = 0; i < normalized.length; i += BATCH_SIZE) {
      const chunk = normalized.slice(i, i + BATCH_SIZE);
      const rows = await supabaseRequest('document_pages', {
        method: 'POST',
        body: chunk,
        prefer: 'return=representation',
      }, config);
      if (Array.isArray(rows)) inserted.push(...rows);
    }
    return inserted;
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

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Persists a single Ask Fred Q&A turn into conversations, messages, and citations.
 * Works identically in Supabase PostgreSQL and local mock DB.
 */
export async function recordConversationTurn(
  {
    conversationId = null,
    createConversationId = null,
    assistantMessageId = null,
    visitorHash = null,
    userId = null,
    userEmail = null,
    userName = null,
    interestReason = null,
    userQuestion = '',
    assistantAnswer = '',
    citations = [],
    modelUsed = null,
    insufficientEvidence = false,
    latencyMs = null,
    inputTokens = 0,
    outputTokens = 0,
    estimatedCostUsd = 0,
    validationSummary = {},
  },
  config = getAskFredConfig()
) {
  const now = new Date().toISOString();
  const userTime = now;
  const assistantTime = new Date(Date.now() + 1).toISOString();
  const isExistingConv = Boolean(conversationId && UUID_REGEX.test(String(conversationId)));
  const convId = isExistingConv
    ? String(conversationId)
    : createConversationId && UUID_REGEX.test(String(createConversationId))
    ? String(createConversationId)
    : crypto.randomUUID();
  const userMsgId = crypto.randomUUID();
  const assistantMsgId =
    assistantMessageId && UUID_REGEX.test(String(assistantMessageId))
      ? String(assistantMessageId)
      : crypto.randomUUID();
  const title = String(userQuestion || 'New Research Session').trim().slice(0, 90) || 'New Research Session';
  const cleanUserId = userId && UUID_REGEX.test(String(userId)) ? String(userId) : null;
  const cleanEmail = userEmail ? String(userEmail).trim().toLowerCase() : null;
  const cleanName = userName ? String(userName).trim().slice(0, 120) : null;
  const cleanReason = interestReason ? String(interestReason).trim().slice(0, 60) : null;

  const enrichedValidationSummary = {
    ...(validationSummary || {}),
    ...(cleanEmail ? { user_email: cleanEmail } : {}),
    ...(cleanName ? { user_name: cleanName } : {}),
    ...(cleanReason ? { interest_reason: cleanReason } : {}),
  };

  const userMsgRow = {
    id: userMsgId,
    conversation_id: convId,
    role: 'user',
    content: String(userQuestion || ''),
    model_used: modelUsed || null,
    insufficient_evidence: false,
    latency_ms: null,
    input_tokens: 0,
    output_tokens: 0,
    estimated_cost_usd: 0,
    validation_summary: {},
    created_at: userTime,
  };

  const assistantMsgRow = {
    id: assistantMsgId,
    conversation_id: convId,
    role: 'assistant',
    content: String(assistantAnswer || ''),
    model_used: modelUsed || null,
    insufficient_evidence: Boolean(insufficientEvidence),
    latency_ms: latencyMs != null ? Math.round(Number(latencyMs)) : null,
    input_tokens: Number(inputTokens || 0),
    output_tokens: Number(outputTokens || 0),
    estimated_cost_usd: Number(estimatedCostUsd || 0),
    validation_summary: enrichedValidationSummary,
    created_at: assistantTime,
  };

  const citationRows = (citations || [])
    .filter((c) => c?.document_id && UUID_REGEX.test(String(c.document_id)))
    .map((c) => ({
      id: crypto.randomUUID(),
      message_id: assistantMsgId,
      document_id: c.document_id,
      page_id: c.page_id && UUID_REGEX.test(String(c.page_id)) ? c.page_id : null,
      page_number: c.page_number != null ? Number(c.page_number) : null,
      page_verified: Boolean(c.page_verified),
      document_title: String(c.document_title || 'Untitled Document'),
      document_date_raw: c.document_date_raw || null,
      source_classification: c.source_classification || 'original_archive_document',
      excerpt: String(c.excerpt || ''),
      internal_url: String(c.internal_url || `/archive/document/${c.document_id}`),
      created_at: assistantTime,
    }));

  if (config.providers.useSupabase) {
    let createdNew = !isExistingConv;
    if (isExistingConv) {
      const existingRows = await supabaseRequest(
        'conversations',
        { query: `id=eq.${encodeURIComponent(convId)}&select=id,message_count` },
        config
      );
      if (Array.isArray(existingRows) && existingRows.length > 0) {
        await supabaseRequest(
          'conversations',
          {
            method: 'PATCH',
            query: `id=eq.${encodeURIComponent(convId)}`,
            body: {
              message_count: Number(existingRows[0].message_count || 0) + 2,
              model_used: modelUsed || null,
            },
          },
          config
        );
      } else {
        createdNew = true;
      }
    }

    if (createdNew) {
      const baseConv = {
        id: convId,
        visitor_hash: visitorHash || null,
        user_id: cleanUserId,
        title,
        model_used: modelUsed || null,
        message_count: 2,
      };
      try {
        await supabaseRequest(
          'conversations',
          {
            method: 'POST',
            body: {
              ...baseConv,
              user_email: cleanEmail,
              user_name: cleanName,
              interest_reason: cleanReason,
            },
          },
          config
        );
      } catch (err) {
        // Fallback cleanly if migration 0003 columns haven't been applied yet
        if (/column|schema cache/i.test(err?.message || '')) {
          await supabaseRequest('conversations', { method: 'POST', body: baseConv }, config);
        } else {
          throw err;
        }
      }
    }

    await supabaseRequest(
      'messages',
      {
        method: 'POST',
        body: [userMsgRow, assistantMsgRow],
      },
      config
    );

    if (citationRows.length > 0) {
      await supabaseRequest(
        'citations',
        {
          method: 'POST',
          body: citationRows,
        },
        config
      );
    }

    return { conversationId: convId, userMessageId: userMsgId, assistantMessageId: assistantMsgId };
  }

  const db = await readLocalDb(config);
  if (!Array.isArray(db.conversations)) db.conversations = [];
  if (!Array.isArray(db.messages)) db.messages = [];
  if (!Array.isArray(db.citations)) db.citations = [];

  const existingConv = db.conversations.find((c) => c.id === convId);
  if (existingConv) {
    existingConv.message_count = Number(existingConv.message_count || 0) + 2;
    existingConv.model_used = modelUsed || existingConv.model_used;
    existingConv.updated_at = assistantTime;
  } else {
    db.conversations.push({
      id: convId,
      visitor_hash: visitorHash || null,
      user_id: cleanUserId,
      user_email: cleanEmail,
      user_name: cleanName,
      interest_reason: cleanReason,
      title,
      model_used: modelUsed || null,
      message_count: 2,
      is_archived: false,
      created_at: now,
      updated_at: assistantTime,
    });
  }

  db.messages.push(userMsgRow, assistantMsgRow);
  db.citations.push(...citationRows);
  writeLocalDb(db, config);

  return { conversationId: convId, userMessageId: userMsgId, assistantMessageId: assistantMsgId };
}

/**
 * Lists recent Ask Fred Q&A turns (question + answer + verified citations + feedback)
 * for the admin Visitor Questions / Logs dashboard.
 */
export async function listRecentResearchLogs(
  { limit = 50, search = '', onlyInsufficient = false, mode = 'all' } = {},
  config = getAskFredConfig()
) {
  const safeLimit = Math.min(Math.max(Number(limit) || 50, 1), 1000);
  let conversations = [];
  let messages = [];
  let citations = [];
  let feedbackRows = [];
  let searchEvents = [];

  if (config.providers.useSupabase) {
    [conversations, searchEvents] = await Promise.all([
      supabaseRequest(
        'conversations',
        { query: `order=updated_at.desc&limit=${Math.min(safeLimit, 200)}` },
        config
      ).then((r) => r || []),
      supabaseRequest(
        'usage_events',
        { query: `event_type=eq.search_box&order=created_at.desc&limit=${Math.min(safeLimit, 500)}` },
        config
      ).then((r) => r || []),
    ]);

    if (conversations.length > 0) {
      const convIds = conversations.map((c) => c.id).join(',');
      messages =
        (await supabaseRequest(
          'messages',
          { query: `conversation_id=in.(${convIds})&order=created_at.asc&limit=500` },
          config
        )) || [];
      const assistantIds = messages
        .filter((m) => m.role === 'assistant')
        .map((m) => m.id);
      if (assistantIds.length > 0) {
        const msgIdList = assistantIds.join(',');
        [citations, feedbackRows] = await Promise.all([
          supabaseRequest(
            'citations',
            { query: `message_id=in.(${msgIdList})&limit=500` },
            config
          ).then((r) => r || []),
          supabaseRequest(
            'user_feedback',
            { query: `message_id=in.(${msgIdList})&limit=500` },
            config
          ).then((r) => r || []),
        ]);
      }
    }
  } else {
    const db = await readLocalDb(config);
    conversations = [...(db.conversations || [])]
      .sort((a, b) => new Date(b.updated_at || b.created_at) - new Date(a.updated_at || a.created_at))
      .slice(0, safeLimit);
    const convSet = new Set(conversations.map((c) => c.id));
    messages = (db.messages || [])
      .filter((m) => convSet.has(m.conversation_id))
      .sort((a, b) => new Date(a.created_at) - new Date(b.created_at));
    const msgSet = new Set(messages.map((m) => m.id));
    citations = (db.citations || []).filter((c) => msgSet.has(c.message_id));
    feedbackRows = (db.user_feedback || []).filter((f) => f.message_id && msgSet.has(f.message_id));
    searchEvents = (db.usage_events || [])
      .filter((e) => e.event_type === 'search_box')
      .sort((a, b) => new Date(b.created_at) - new Date(a.created_at))
      .slice(0, safeLimit);
  }

  const convMap = new Map(conversations.map((c) => [c.id, c]));
  const citationsByMsg = new Map();
  for (const c of citations) {
    if (!citationsByMsg.has(c.message_id)) citationsByMsg.set(c.message_id, []);
    citationsByMsg.get(c.message_id).push(c);
  }
  const feedbackByMsg = new Map();
  for (const f of feedbackRows) {
    if (!feedbackByMsg.has(f.message_id)) feedbackByMsg.set(f.message_id, []);
    feedbackByMsg.get(f.message_id).push(f);
  }

  // Group Mode A messages by conversation into Q&A turns
  const msgsByConv = new Map();
  for (const m of messages) {
    if (!msgsByConv.has(m.conversation_id)) msgsByConv.set(m.conversation_id, []);
    msgsByConv.get(m.conversation_id).push(m);
  }

  const turns = [];
  for (const [convId, convMsgs] of msgsByConv.entries()) {
    const conv = convMap.get(convId);
    for (let i = 0; i < convMsgs.length; i += 1) {
      const m = convMsgs[i];
      if (m.role !== 'assistant') continue;
      let userMsg = null;
      for (let j = i - 1; j >= 0; j -= 1) {
        if (convMsgs[j].role === 'user') {
          userMsg = convMsgs[j];
          break;
        }
      }
      const isPreset = Boolean(
        m.validation_summary?.is_preset || m.model_used === 'preset_approved'
      );
      turns.push({
        id: m.id,
        entry_type: isPreset ? 'preset' : 'mode_a_ask_fred',
        conversation_id: convId,
        visitor_hash: conv?.visitor_hash || null,
        user_email: conv?.user_email || m.validation_summary?.user_email || null,
        user_name: conv?.user_name || m.validation_summary?.user_name || null,
        interest_reason: conv?.interest_reason || m.validation_summary?.interest_reason || null,
        source: isPreset ? 'preset' : m.validation_summary?.source || 'public_ask_fred',
        question: userMsg?.content || conv?.title || '',
        answer: m.content || '',
        model_used: m.model_used || conv?.model_used || null,
        insufficient_evidence: Boolean(m.insufficient_evidence),
        result_count: null,
        latency_ms: m.latency_ms ?? null,
        estimated_cost_usd: isPreset ? 0 : Number(m.estimated_cost_usd || 0),
        citations: citationsByMsg.get(m.id) || [],
        feedback: feedbackByMsg.get(m.id) || [],
        created_at: m.created_at,
      });
    }
  }

  // Append Mode B (Search the Box) logged searches, including zero-result searches
  for (const ev of searchEvents) {
    const meta = ev.metadata || {};
    const queryText = String(meta.query || '').trim();
    if (!queryText) continue;
    const totalCount = Number(meta.totalCount || 0);
    const exactCount = Number(meta.exactCount || 0);
    const approxCount = Number(meta.approximateCount || 0);
    const topMatches = Array.isArray(meta.topMatches) ? meta.topMatches : [];

    turns.push({
      id: ev.id,
      entry_type: 'mode_b_search',
      conversation_id: null,
      visitor_hash: ev.visitor_hash || null,
      user_email: meta.user_email || null,
      user_name: meta.user_name || null,
      interest_reason: meta.interest_reason || null,
      source: meta.source || 'public_search_box',
      question: queryText,
      answer:
        totalCount === 0
          ? '0 matching approved pages found.'
          : `${totalCount} matching page(s) found (${exactCount} exact, ${approxCount} approximate)${meta.fuzzy ? ' · fuzzy enabled' : ''}.`,
      model_used: 'search_the_box',
      insufficient_evidence: totalCount === 0,
      result_count: totalCount,
      latency_ms: ev.latency_ms ?? null,
      estimated_cost_usd: 0,
      citations: topMatches.map((m, idx) => ({
        id: `${ev.id}-${idx}`,
        document_id: m.document_id,
        document_title: m.document_title,
        page_number: m.page_number,
        page_verified: Boolean(m.page_verified),
        internal_url: m.internal_url || `/archive/document/${m.document_id}?page=${m.page_number}`,
      })),
      feedback: [],
      created_at: ev.created_at,
    });
  }

  turns.sort((a, b) => new Date(b.created_at) - new Date(a.created_at));

  const q = String(search || '').trim().toLowerCase();
  const filtered = turns.filter((t) => {
    if (mode === 'ask_fred' && t.entry_type !== 'mode_a_ask_fred') return false;
    if (mode === 'search_box' && t.entry_type !== 'mode_b_search') return false;
    if (mode === 'preset' && t.entry_type !== 'preset') return false;
    if (onlyInsufficient && !t.insufficient_evidence) return false;
    if (q) {
      const hay = `${t.user_email || ''} ${t.user_name || ''} ${t.interest_reason || ''} ${t.question} ${t.answer} ${(t.citations || []).map((c) => c.document_title).join(' ')}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  const modeATurns = turns.filter((t) => t.entry_type === 'mode_a_ask_fred' || t.entry_type === 'preset');
  const presetTurns = turns.filter((t) => t.entry_type === 'preset');
  const modeBTurns = turns.filter((t) => t.entry_type === 'mode_b_search');

  const summary = {
    totalQuestions: modeATurns.length,
    presetCount: presetTurns.length,
    answeredCount: modeATurns.filter((t) => !t.insufficient_evidence).length,
    insufficientCount: turns.filter((t) => t.insufficient_evidence).length,
    totalSearches: modeBTurns.length,
    zeroResultSearches: modeBTurns.filter((t) => t.result_count === 0).length,
    helpfulCount: modeATurns.reduce(
      (sum, t) => sum + t.feedback.filter((f) => f.rating === 'helpful').length,
      0
    ),
    flaggedCount: modeATurns.reduce(
      (sum, t) => sum + t.feedback.filter((f) => f.rating !== 'helpful').length,
      0
    ),
  };

  return {
    logs: filtered.slice(0, safeLimit),
    summary,
  };
}

export async function getReaderEntitlementByEmail(email, config = getAskFredConfig()) {
  const cleanEmail = String(email || '').trim().toLowerCase();
  if (!cleanEmail) return null;

  if (config.providers.useSupabase) {
    const rows = await supabaseRequest(
      'access_entitlements',
      { query: `email=ilike.${encodeURIComponent(cleanEmail)}&limit=1` },
      config
    );
    return Array.isArray(rows) && rows.length > 0 ? rows[0] : null;
  }

  const db = await readLocalDb(config);
  return (
    (db.access_entitlements || []).find(
      (e) => String(e.email || '').trim().toLowerCase() === cleanEmail
    ) || null
  );
}

export async function upsertReaderEntitlement(record, config = getAskFredConfig()) {
  const cleanEmail = String(record.email || '').trim().toLowerCase();
  if (!cleanEmail) throw new Error('Email is required for reader entitlement.');
  const now = new Date().toISOString();
  const cleanUserId =
    record.user_id && UUID_REGEX.test(String(record.user_id)) ? String(record.user_id) : null;

  if (config.providers.useSupabase) {
    const existing = await getReaderEntitlementByEmail(cleanEmail, config);
    const fullPatch = {
      ...(cleanUserId ? { user_id: cleanUserId } : {}),
      email: cleanEmail,
      ...(record.full_name !== undefined ? { full_name: record.full_name } : {}),
      ...(record.interest_reason !== undefined ? { interest_reason: record.interest_reason } : {}),
      ...(record.interest_note !== undefined ? { interest_note: record.interest_note } : {}),
      access_tier: record.access_tier || existing?.access_tier || 'free_user',
      daily_question_limit:
        record.daily_question_limit ?? existing?.daily_question_limit ?? config.limits.freeUserQuestionsPerDay,
      active: existing?.active !== undefined ? existing.active : true,
    };

    const writeSupabase = async (bodyObj) => {
      if (existing) {
        const rows = await supabaseRequest(
          'access_entitlements',
          {
            method: 'PATCH',
            query: `id=eq.${encodeURIComponent(existing.id)}`,
            body: bodyObj,
            prefer: 'return=representation',
          },
          config
        );
        return rows?.[0] || { ...existing, ...bodyObj };
      }
      const rows = await supabaseRequest(
        'access_entitlements',
        {
          method: 'POST',
          body: { id: crypto.randomUUID(), ...bodyObj },
          prefer: 'return=representation',
        },
        config
      );
      return rows?.[0] || bodyObj;
    };

    try {
      return await writeSupabase(fullPatch);
    } catch (err) {
      // Fallback cleanly if migration 0003 columns haven't been applied yet
      if (/column|schema cache/i.test(err?.message || '')) {
        const { full_name: _a, interest_reason: _b, interest_note: _c, ...baseOnly } = fullPatch;
        const saved = await writeSupabase(baseOnly);
        return {
          ...saved,
          full_name: record.full_name ?? existing?.full_name ?? null,
          interest_reason: record.interest_reason ?? existing?.interest_reason ?? null,
        };
      }
      throw err;
    }
  }

  const db = await readLocalDb(config);
  if (!Array.isArray(db.access_entitlements)) db.access_entitlements = [];
  const idx = db.access_entitlements.findIndex(
    (e) => String(e.email || '').trim().toLowerCase() === cleanEmail
  );
  if (idx !== -1) {
    db.access_entitlements[idx] = {
      ...db.access_entitlements[idx],
      ...(cleanUserId ? { user_id: cleanUserId } : {}),
      ...(record.full_name !== undefined ? { full_name: record.full_name } : {}),
      ...(record.interest_reason !== undefined ? { interest_reason: record.interest_reason } : {}),
      ...(record.interest_note !== undefined ? { interest_note: record.interest_note } : {}),
      ...(record.access_tier ? { access_tier: record.access_tier } : {}),
      ...(record.daily_question_limit !== undefined
        ? { daily_question_limit: record.daily_question_limit }
        : {}),
      updated_at: now,
    };
    writeLocalDb(db, config);
    return db.access_entitlements[idx];
  }

  const created = {
    id: crypto.randomUUID(),
    user_id: cleanUserId,
    email: cleanEmail,
    full_name: record.full_name || null,
    interest_reason: record.interest_reason || 'other',
    interest_note: record.interest_note || null,
    access_tier: record.access_tier || 'free_user',
    daily_question_limit: record.daily_question_limit ?? config.limits.freeUserQuestionsPerDay,
    allow_advanced_model: false,
    allow_document_downloads: false,
    active: true,
    created_at: now,
    updated_at: now,
  };
  db.access_entitlements.push(created);
  writeLocalDb(db, config);
  return created;
}

// -----------------------------------------------------------------------------
// Preset Questions (Pre-Approved Zero-Cost Answers, Server-Write Only)
// -----------------------------------------------------------------------------
export async function listPresetQuestions(config = getAskFredConfig()) {
  if (config.providers.useSupabase) {
    try {
      const rows = await supabaseRequest(
        'preset_questions',
        { query: 'order=display_order.asc,created_at.asc&limit=100' },
        config
      );
      return Array.isArray(rows) ? rows : [];
    } catch (err) {
      // Gracefully return empty if migration 0005 hasn't been applied yet
      if (/relation|does not exist|schema cache|404/i.test(err?.message || '')) {
        return [];
      }
      throw err;
    }
  }

  const db = await readLocalDb(config);
  return [...(db.preset_questions || [])].sort(
    (a, b) => (a.display_order || 0) - (b.display_order || 0)
  );
}

export async function getPresetQuestionById(presetId, config = getAskFredConfig()) {
  if (!presetId) return null;
  if (config.providers.useSupabase) {
    const rows = await supabaseRequest(
      'preset_questions',
      { query: `id=eq.${encodeURIComponent(presetId)}&limit=1` },
      config
    );
    return Array.isArray(rows) && rows.length > 0 ? rows[0] : null;
  }

  const db = await readLocalDb(config);
  return (db.preset_questions || []).find((p) => p.id === presetId) || null;
}

export async function createPresetQuestionRecord(record, config = getAskFredConfig()) {
  const now = new Date().toISOString();
  const full = {
    id: record.id || crypto.randomUUID(),
    question: record.question,
    normalized_question: record.normalized_question,
    answer: record.answer || '',
    citations: Array.isArray(record.citations) ? record.citations : [],
    cited_document_ids: Array.isArray(record.cited_document_ids) ? record.cited_document_ids : [],
    suggested_follow_ups: Array.isArray(record.suggested_follow_ups) ? record.suggested_follow_ups : [],
    status: record.status || 'draft',
    is_enabled: record.is_enabled !== undefined ? Boolean(record.is_enabled) : true,
    display_order: Number(record.display_order ?? 0),
    approved_at: record.approved_at || null,
    approved_by: record.approved_by || null,
    last_updated_by: record.last_updated_by || null,
    created_at: now,
    updated_at: now,
  };

  if (config.providers.useSupabase) {
    const rows = await supabaseRequest(
      'preset_questions',
      { method: 'POST', body: full, prefer: 'return=representation' },
      config
    );
    return rows?.[0] || full;
  }

  const db = await readLocalDb(config);
  if (!Array.isArray(db.preset_questions)) db.preset_questions = [];
  db.preset_questions.push(full);
  writeLocalDb(db, config);
  return full;
}

export async function updatePresetQuestionRecord(presetId, patch, config = getAskFredConfig()) {
  const updatedPatch = { ...patch, updated_at: new Date().toISOString() };

  if (config.providers.useSupabase) {
    const rows = await supabaseRequest(
      'preset_questions',
      {
        method: 'PATCH',
        query: `id=eq.${encodeURIComponent(presetId)}`,
        body: updatedPatch,
        prefer: 'return=representation',
      },
      config
    );
    return rows?.[0] || null;
  }

  const db = await readLocalDb(config);
  if (!Array.isArray(db.preset_questions)) db.preset_questions = [];
  const idx = db.preset_questions.findIndex((p) => p.id === presetId);
  if (idx === -1) return null;
  db.preset_questions[idx] = { ...db.preset_questions[idx], ...updatedPatch };
  writeLocalDb(db, config);
  return db.preset_questions[idx];
}

export async function deletePresetQuestionRecord(presetId, config = getAskFredConfig()) {
  if (config.providers.useSupabase) {
    await supabaseRequest(
      'preset_questions',
      { method: 'DELETE', query: `id=eq.${encodeURIComponent(presetId)}` },
      config
    );
    return true;
  }

  const db = await readLocalDb(config);
  if (!Array.isArray(db.preset_questions)) return false;
  db.preset_questions = db.preset_questions.filter((p) => p.id !== presetId);
  writeLocalDb(db, config);
  return true;
}

/**
 * Lists a signed-in reader's own non-archived conversations (strictly scoped to their email/visitorHash)
 * with ordered messages and verified citations so they can resume any past session on /ask-fred.
 */
export async function listUserConversations(
  { userEmail, visitorHash = null, limit = 20 } = {},
  config = getAskFredConfig()
) {
  const cleanEmail = String(userEmail || '').trim().toLowerCase();
  if (!cleanEmail) return [];
  const safeLimit = Math.min(Math.max(Number(limit) || 20, 1), 50);

  let conversations = [];
  let messages = [];
  let citations = [];

  if (config.providers.useSupabase) {
    // Match by user_email (post-0003) or visitor_hash (pre-0003), strictly non-archived
    const orParts = [`user_email.ilike.${cleanEmail}`];
    if (visitorHash) orParts.push(`visitor_hash.eq.${visitorHash}`);
    try {
      conversations =
        (await supabaseRequest(
          'conversations',
          {
            query: `is_archived=eq.false&or=(${encodeURIComponent(
              orParts.join(',')
            )})&order=updated_at.desc&limit=${safeLimit}`,
          },
          config
        )) || [];
    } catch (err) {
      // Fallback if user_email column isn't present yet
      if (visitorHash && /column|schema cache/i.test(err?.message || '')) {
        conversations =
          (await supabaseRequest(
            'conversations',
            {
              query: `is_archived=eq.false&visitor_hash=eq.${encodeURIComponent(
                visitorHash
              )}&order=updated_at.desc&limit=${safeLimit}`,
            },
            config
          )) || [];
      } else {
        throw err;
      }
    }

    if (conversations.length > 0) {
      const convIds = conversations.map((c) => c.id).join(',');
      messages =
        (await supabaseRequest(
          'messages',
          { query: `conversation_id=in.(${convIds})&order=created_at.asc&limit=500` },
          config
        )) || [];
      const assistantIds = messages.filter((m) => m.role === 'assistant').map((m) => m.id);
      if (assistantIds.length > 0) {
        citations =
          (await supabaseRequest(
            'citations',
            { query: `message_id=in.(${assistantIds.join(',')})&limit=500` },
            config
          )) || [];
      }
    }
  } else {
    const db = await readLocalDb(config);
    conversations = (db.conversations || [])
      .filter((c) => {
        if (c.is_archived) return false;
        const emailMatch = String(c.user_email || '').trim().toLowerCase() === cleanEmail;
        const hashMatch = Boolean(visitorHash && c.visitor_hash === visitorHash);
        return emailMatch || hashMatch;
      })
      .sort((a, b) => new Date(b.updated_at || b.created_at) - new Date(a.updated_at || a.created_at))
      .slice(0, safeLimit);

    const convSet = new Set(conversations.map((c) => c.id));
    messages = (db.messages || [])
      .filter((m) => convSet.has(m.conversation_id))
      .sort((a, b) => new Date(a.created_at) - new Date(b.created_at));
    const msgSet = new Set(messages.map((m) => m.id));
    citations = (db.citations || []).filter((c) => msgSet.has(c.message_id));
  }

  const citationsByMsg = new Map();
  for (const c of citations) {
    if (!citationsByMsg.has(c.message_id)) citationsByMsg.set(c.message_id, []);
    citationsByMsg.get(c.message_id).push({
      document_id: c.document_id,
      page_id: c.page_id || null,
      page_number: c.page_number ?? null,
      page_verified: Boolean(c.page_verified),
      document_title: c.document_title,
      document_date_raw: c.document_date_raw || null,
      source_classification: c.source_classification || 'original_archive_document',
      excerpt: c.excerpt || '',
      internal_url: c.internal_url || `/archive/document/${c.document_id}`,
    });
  }

  const msgsByConv = new Map();
  for (const m of messages) {
    if (!msgsByConv.has(m.conversation_id)) msgsByConv.set(m.conversation_id, []);
    msgsByConv.get(m.conversation_id).push({
      id: m.id,
      messageId: m.role === 'assistant' ? m.id : null,
      role: m.role,
      content: m.content || '',
      citations: m.role === 'assistant' ? citationsByMsg.get(m.id) || [] : [],
      insufficientEvidence: Boolean(m.insufficient_evidence),
      created_at: m.created_at,
    });
  }

  return conversations
    .map((c) => {
      const convMessages = msgsByConv.get(c.id) || [];
      return {
        id: c.id,
        title: c.title || convMessages[0]?.content?.slice(0, 90) || 'Research Session',
        message_count: convMessages.length,
        updated_at: c.updated_at || c.created_at,
        created_at: c.created_at,
        messages: convMessages,
      };
    })
    .filter((c) => c.messages.length > 0);
}

/**
 * Soft-archives a conversation ONLY if it belongs to the requesting user's email/visitorHash.
 */
export async function archiveUserConversation(
  { conversationId, userEmail, visitorHash = null },
  config = getAskFredConfig()
) {
  const cleanEmail = String(userEmail || '').trim().toLowerCase();
  if (!conversationId || !cleanEmail) return false;

  if (config.providers.useSupabase) {
    const rows = await supabaseRequest(
      'conversations',
      { query: `id=eq.${encodeURIComponent(conversationId)}&limit=1` },
      config
    );
    const conv = Array.isArray(rows) ? rows[0] : null;
    if (!conv) return false;
    const owns =
      String(conv.user_email || '').trim().toLowerCase() === cleanEmail ||
      Boolean(visitorHash && conv.visitor_hash === visitorHash);
    if (!owns) return false;

    await supabaseRequest(
      'conversations',
      {
        method: 'PATCH',
        query: `id=eq.${encodeURIComponent(conversationId)}`,
        body: { is_archived: true },
      },
      config
    );
    return true;
  }

  const db = await readLocalDb(config);
  const conv = (db.conversations || []).find((c) => c.id === conversationId);
  if (!conv) return false;
  const owns =
    String(conv.user_email || '').trim().toLowerCase() === cleanEmail ||
    Boolean(visitorHash && conv.visitor_hash === visitorHash);
  if (!owns) return false;
  conv.is_archived = true;
  conv.updated_at = new Date().toISOString();
  writeLocalDb(db, config);
  return true;
}

/**
 * Loads private, admin-approved Book Narrative documents strictly for server-side
 * "It's in the book" detection. NEVER exposed in Search the Box, Document Viewer,
 * public storage, or Gemini File Search.
 */
export async function listPrivateApprovedBookCorpus(
  { allowSynthetic = false } = {},
  config = getAskFredConfig()
) {
  const includeSynthetic = allowSynthetic || config.providerMode === 'mock';

  if (config.providers.useSupabase) {
    const syntheticFilter = includeSynthetic ? '' : '&is_synthetic=eq.false';
    const docs =
      (await supabaseRequest(
        'documents',
        {
          query: `publication_status=eq.private&review_status=eq.approved&source_classification=eq.book_narrative${syntheticFilter}&select=id,display_title,source_classification,document_type`,
        },
        config
      )) || [];
    if (docs.length === 0) return [];

    const docIds = docs.map((d) => d.id);
    const pages =
      (await supabaseRequest(
        'document_pages',
        {
          query: `document_id=in.(${docIds.join(',')})&select=id,document_id,page_number,approved_transcription,raw_ocr_text&order=page_number.asc&limit=1000`,
        },
        config
      )) || [];

    const pagesByDoc = new Map();
    for (const p of pages) {
      if (!pagesByDoc.has(p.document_id)) pagesByDoc.set(p.document_id, []);
      pagesByDoc.get(p.document_id).push(p);
    }

    return docs.map((d) => ({ document: d, pages: pagesByDoc.get(d.id) || [] }));
  }

  const db = await readLocalDb(config);
  const docs = (db.documents || []).filter(
    (d) =>
      d.publication_status === 'private' &&
      d.review_status === 'approved' &&
      d.source_classification === 'book_narrative' &&
      (includeSynthetic || !d.is_synthetic)
  );
  return docs.map((d) => ({
    document: d,
    pages: (db.document_pages || [])
      .filter((p) => p.document_id === d.id)
      .sort((a, b) => a.page_number - b.page_number),
  }));
}
