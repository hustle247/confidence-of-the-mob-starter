import fs from 'fs';
import path from 'path';
import { GoogleGenAI } from '@google/genai';
import { getAskFredConfig } from './config.js';
import {
  appendAuditLog,
  appendProcessingEvent,
  createSearchIndexRecord,
  getDocumentById,
  listApprovedPublishedCorpus,
  listSearchIndexRecords,
  updateDocumentRecord,
  updateSearchIndexRecord,
} from './db.js';
import {
  estimateModelCostUsd,
  estimateTokenCount,
  invalidateArchiveCaches,
  recordUsage,
} from './usage.js';

const MOCK_STORE_FILENAME = 'file-search-store.json';

function getMockStorePath(config = getAskFredConfig()) {
  return path.join(config.local.dataDir, MOCK_STORE_FILENAME);
}

function readMockStore(config = getAskFredConfig()) {
  const storePath = getMockStorePath(config);
  if (!fs.existsSync(storePath)) {
    return {
      storeId: 'fileSearchStores/mock-ask-fred-local',
      displayName: 'Ask Fred Local Mock File Search Store',
      embeddingModel: config.gemini.embeddingModel,
      documents: {},
      updatedAt: new Date().toISOString(),
    };
  }
  return JSON.parse(fs.readFileSync(storePath, 'utf8'));
}

function writeMockStore(store, config = getAskFredConfig()) {
  const storePath = getMockStorePath(config);
  fs.mkdirSync(path.dirname(storePath), { recursive: true });
  store.updatedAt = new Date().toISOString();
  const tmp = `${storePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(store, null, 2), 'utf8');
  fs.renameSync(tmp, storePath);
}

/**
 * Prepares the deterministic, approved-only text payload for Gemini File Search indexing.
 * NEVER includes raw_ocr_text, private pages, or unapproved drafts.
 * Embeds deterministic page anchors so citations map back to exact document_pages rows.
 */
export function prepareIndexableDocumentPayload(document, pages) {
  const publishedPages = (pages || [])
    .filter((p) => p.is_published)
    .sort((a, b) => a.page_number - b.page_number);

  const meta = document.approved_metadata || {};
  const headerLines = [
    `# ${document.display_title}`,
    `DOCUMENT_ID: ${document.id}`,
    `SOURCE_CLASSIFICATION: ${document.source_classification}`,
    `DOCUMENT_TYPE: ${document.document_type}`,
    `HISTORICAL_DATE: ${document.document_date_raw || 'Unknown'} (${document.date_precision || 'unknown'})`,
    `VERSION: ${document.version_number || 1}`,
  ];

  if (document.description) headerLines.push(`SUMMARY: ${document.description}`);
  if (Array.isArray(meta.people) && meta.people.length) {
    headerLines.push(`PEOPLE: ${meta.people.join(', ')}`);
  }
  if (Array.isArray(meta.aliases) && meta.aliases.length) {
    headerLines.push(`ALIASES: ${meta.aliases.join(', ')}`);
  }
  if (Array.isArray(meta.organizations) && meta.organizations.length) {
    headerLines.push(`ORGANIZATIONS: ${meta.organizations.join(', ')}`);
  }
  if (Array.isArray(meta.locations) && meta.locations.length) {
    headerLines.push(`LOCATIONS: ${meta.locations.join(', ')}`);
  }

  const pageBlocks = publishedPages.map((p) =>
    [
      `[[DOC_ID:${document.id} | PAGE_NUM:${p.page_number} | PAGE_ID:${p.id}]]`,
      `--- PAGE ${p.page_number} ---`,
      String(p.approved_transcription || '').trim(),
    ].join('\n')
  );

  const fullText = `${headerLines.join('\n')}\n\n${pageBlocks.join('\n\n')}\n`;
  const tokenEstimate = estimateTokenCount(fullText);

  const customMetadata = [
    { key: 'document_id', stringValue: String(document.id) },
    { key: 'document_type', stringValue: String(document.document_type || 'other') },
    { key: 'source_classification', stringValue: String(document.source_classification || 'original_archive_document') },
    { key: 'version_number', numericValue: Number(document.version_number || 1) },
  ];
  if (document.document_date_start) {
    customMetadata.push({ key: 'date_start', stringValue: String(document.document_date_start) });
  }

  return {
    fullText,
    publishedPages,
    tokenEstimate,
    customMetadata,
    displayName: `${document.display_title} [${document.id.slice(0, 8)}]`,
  };
}

let cachedLiveStoreId = null;

/**
 * Ensures a single Gemini File Search Store is reused (never creating duplicate stores per request).
 * Resolution order in live mode:
 *   1. GEMINI_FILE_SEARCH_STORE_ID env var
 *   2. In-memory cached store ID
 *   3. Existing store from Gemini API matching displayName 'ask-fred-approved-archive'
 *   4. Create once only if no store exists
 */
export async function ensureFileSearchStore(config = getAskFredConfig()) {
  if (config.providers.useGemini) {
    if (config.gemini.fileSearchStoreId) {
      cachedLiveStoreId = config.gemini.fileSearchStoreId;
      return {
        storeId: config.gemini.fileSearchStoreId,
        provider: 'gemini_file_search',
        created: false,
      };
    }

    if (cachedLiveStoreId) {
      return {
        storeId: cachedLiveStoreId,
        provider: 'gemini_file_search',
        created: false,
      };
    }

    // Look up existing store first so we NEVER create duplicate empty stores
    try {
      const listRes = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/fileSearchStores?pageSize=20&key=${encodeURIComponent(
          config.gemini.apiKey
        )}`
      );
      if (listRes.ok) {
        const listData = await listRes.json();
        const existing = (listData.fileSearchStores || []).find(
          (s) => s.displayName === 'ask-fred-approved-archive'
        );
        if (existing?.name) {
          cachedLiveStoreId = existing.name;
          return {
            storeId: existing.name,
            provider: 'gemini_file_search',
            created: false,
          };
        }
      }
    } catch {
      // Fall through to create if listing fails
    }

    const ai = new GoogleGenAI({ apiKey: config.gemini.apiKey });
    let store;
    try {
      store = await ai.fileSearchStores.create({
        config: {
          displayName: 'ask-fred-approved-archive',
          embeddingModel: `models/${config.gemini.embeddingModel}`,
        },
      });
    } catch {
      try {
        store = await ai.fileSearchStores.create({
          config: {
            displayName: 'ask-fred-approved-archive',
            embeddingModel: 'models/gemini-embedding-001',
          },
        });
      } catch {
        store = await ai.fileSearchStores.create({
          config: {
            displayName: 'ask-fred-approved-archive',
          },
        });
      }
    }
    cachedLiveStoreId = store.name;
    return {
      storeId: store.name,
      provider: 'gemini_file_search',
      created: true,
    };
  }

  const mockStore = readMockStore(config);
  writeMockStore(mockStore, config);
  return {
    storeId: mockStore.storeId,
    provider: 'mock_file_search',
    created: false,
  };
}

async function deleteProviderDocument(storeId, providerDocumentId, config = getAskFredConfig()) {
  if (!providerDocumentId) return false;

  if (config.providers.useGemini) {
    try {
      const ai = new GoogleGenAI({ apiKey: config.gemini.apiKey });
      if (ai.fileSearchStores?.documents?.delete) {
        await ai.fileSearchStores.documents.delete({
          name: providerDocumentId,
          config: { force: true },
        });
        return true;
      }
    } catch {
      // Fall through to REST force=true delete
    }
    try {
      const url = `https://generativelanguage.googleapis.com/v1beta/${providerDocumentId}?force=true&key=${encodeURIComponent(
        config.gemini.apiKey
      )}`;
      const res = await fetch(url, { method: 'DELETE' });
      return res.ok || res.status === 404;
    } catch {
      return false;
    }
  }

  const mockStore = readMockStore(config);
  if (mockStore.documents[providerDocumentId]) {
    delete mockStore.documents[providerDocumentId];
    writeMockStore(mockStore, config);
    return true;
  }
  return false;
}

/**
 * Deletes any duplicate 'ask-fred-approved-archive' File Search Stores other than activeStoreId.
 */
export async function cleanupDuplicateFileSearchStores(activeStoreId, config = getAskFredConfig()) {
  if (!config.providers.useGemini || !activeStoreId) return { deleted: [] };
  const deleted = [];
  try {
    const listRes = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/fileSearchStores?pageSize=50&key=${encodeURIComponent(
        config.gemini.apiKey
      )}`
    );
    if (!listRes.ok) return { deleted };
    const data = await listRes.json();
    for (const store of data.fileSearchStores || []) {
      if (
        store.name &&
        store.name !== activeStoreId &&
        store.displayName === 'ask-fred-approved-archive'
      ) {
        const delRes = await fetch(
          `https://generativelanguage.googleapis.com/v1beta/${store.name}?force=true&key=${encodeURIComponent(
            config.gemini.apiKey
          )}`,
          { method: 'DELETE' }
        );
        if (delRes.ok || delRes.status === 404) {
          deleted.push(store.name);
        }
      }
    }
  } catch {
    // Non-fatal cleanup
  }
  return { deleted };
}

/**
 * Removes a document from the active File Search Store and invalidates caches.
 * Guarantees unpublished/redacted documents cannot keep appearing in public answers.
 */
export async function removeDocumentFromIndex(
  documentId,
  { actorEmail = 'system', config = getAskFredConfig() } = {}
) {
  const existing = await getDocumentById(documentId, config);
  const indexRecords = await listSearchIndexRecords(documentId, config);
  const activeRecords = indexRecords.filter((r) => r.status === 'indexed' || r.status === 'indexing');

  let removedCount = 0;
  for (const rec of activeRecords) {
    if (rec.provider_document_id) {
      await deleteProviderDocument(rec.store_id, rec.provider_document_id, config);
      removedCount += 1;
    }
    await updateSearchIndexRecord(
      rec.id,
      { status: 'removed', removed_at: new Date().toISOString() },
      config
    );
  }

  // Also check provider_index_ids on the document record directly
  const docProviderId = existing?.document?.provider_index_ids?.gemini_file_search;
  if (docProviderId) {
    await deleteProviderDocument(config.gemini.fileSearchStoreId || 'mock', docProviderId, config);
  }

  if (existing?.document) {
    await updateDocumentRecord(
      documentId,
      {
        indexing_status: 'removed',
        provider_index_ids: {
          ...(existing.document.provider_index_ids || {}),
          gemini_file_search: null,
        },
      },
      config
    );

    await appendProcessingEvent(
      {
        document_id: documentId,
        stage: 'index_removal',
        level: 'info',
        message: `Removed document from public search index (${removedCount} active record(s) purged).`,
      },
      config
    );
  }

  invalidateArchiveCaches();

  await appendAuditLog(
    {
      actor_email: actorEmail,
      action: 'index.remove_document',
      resource_type: 'document',
      resource_id: documentId,
      details: { removedCount },
    },
    config
  );

  return { ok: true, removedCount };
}

/**
 * Indexes a single approved, published document into Gemini File Search (or local mock store)
 * WITHOUT repeating OCR. Removes any stale version first.
 */
export async function indexDocument(
  documentId,
  { actorEmail = 'system', config = getAskFredConfig() } = {}
) {
  const detail = await getDocumentById(documentId, config);
  if (!detail || !detail.document) {
    throw new Error(`Document not found: ${documentId}`);
  }

  const doc = detail.document;

  // Hard security gate: ONLY approved, published, public documents may enter the public index
  if (
    doc.publication_status !== 'published' ||
    doc.review_status !== 'approved' ||
    doc.access_level !== 'public'
  ) {
    throw new Error(
      'Only approved, published, public documents may be indexed into the public Ask Fred store.'
    );
  }

  if (config.providerMode === 'live' && config.isProd && doc.is_synthetic) {
    throw new Error('Synthetic test fixtures cannot be indexed into the live production store.');
  }

  const payload = prepareIndexableDocumentPayload(doc, detail.pages);
  if (payload.publishedPages.length === 0) {
    throw new Error('Document has no published pages to index.');
  }

  const storeInfo = await ensureFileSearchStore(config);

  // Purge any prior indexed version so stale or pre-redaction text never persists
  const priorRecords = await listSearchIndexRecords(documentId, config);
  for (const prev of priorRecords.filter((r) => r.status === 'indexed' && r.provider_document_id)) {
    await deleteProviderDocument(prev.store_id, prev.provider_document_id, config);
    await updateSearchIndexRecord(
      prev.id,
      { status: 'removed', removed_at: new Date().toISOString() },
      config
    );
  }

  await updateDocumentRecord(documentId, { indexing_status: 'indexing' }, config);

  const indexCostUsd = estimateModelCostUsd(config.gemini.embeddingModel, payload.tokenEstimate, 0);
  const indexRecord = await createSearchIndexRecord(
    {
      document_id: documentId,
      provider: storeInfo.provider,
      store_id: storeInfo.storeId,
      version_indexed: doc.version_number || 1,
      status: 'indexing',
      token_count_estimate: payload.tokenEstimate,
      cost_estimate_usd: indexCostUsd,
    },
    config
  );

  const startMs = Date.now();
  try {
    let providerDocumentId = null;
    let operationName = null;

    if (config.providers.useGemini) {
      const ai = new GoogleGenAI({ apiKey: config.gemini.apiKey });
      const blob = new Blob([payload.fullText], { type: 'text/plain' });

      let operation = await ai.fileSearchStores.uploadToFileSearchStore({
        fileSearchStoreName: storeInfo.storeId,
        file: blob,
        config: {
          displayName: payload.displayName,
          mimeType: 'text/plain',
          customMetadata: payload.customMetadata,
        },
      });

      operationName = operation?.name || null;

      // Poll LRO with bounded timeout (up to 60s)
      const deadline = Date.now() + 60_000;
      while (operation && !operation.done) {
        if (Date.now() > deadline) {
          throw new Error('Gemini File Search indexing operation timed out while polling.');
        }
        await new Promise((r) => setTimeout(r, 2000));
        operation = await ai.operations.get({ operation });
      }

      if (operation?.error) {
        throw new Error(operation.error.message || 'Gemini File Search indexing failed.');
      }

      providerDocumentId =
        operation?.response?.documentName ||
        operation?.response?.name ||
        `${storeInfo.storeId}/documents/${documentId}-v${doc.version_number || 1}`;
    } else {
      // Local deterministic mock File Search Store
      const mockStore = readMockStore(config);
      providerDocumentId = `${storeInfo.storeId}/documents/${documentId}-v${doc.version_number || 1}`;
      operationName = `operations/mock-index-${documentId.slice(0, 8)}-v${doc.version_number || 1}`;

      mockStore.documents[providerDocumentId] = {
        providerDocumentId,
        documentId: doc.id,
        displayName: payload.displayName,
        displayTitle: doc.display_title,
        documentDateRaw: doc.document_date_raw,
        documentType: doc.document_type,
        sourceClassification: doc.source_classification,
        versionNumber: doc.version_number || 1,
        fullText: payload.fullText,
        pages: payload.publishedPages.map((p) => ({
          pageId: p.id,
          pageNumber: p.page_number,
          text: p.approved_transcription,
        })),
        indexedAt: new Date().toISOString(),
      };
      writeMockStore(mockStore, config);
    }

    const now = new Date().toISOString();
    await updateSearchIndexRecord(
      indexRecord.id,
      {
        provider_document_id: providerDocumentId,
        provider_operation_name: operationName,
        status: 'indexed',
        indexed_at: now,
      },
      config
    );

    await updateDocumentRecord(
      documentId,
      {
        indexing_status: 'indexed',
        provider_index_ids: {
          ...(doc.provider_index_ids || {}),
          [storeInfo.provider]: providerDocumentId,
          gemini_file_search: providerDocumentId,
          store_id: storeInfo.storeId,
        },
      },
      config
    );

    await recordUsage(
      {
        event_type: 'index_upload',
        provider: storeInfo.provider,
        model: config.gemini.embeddingModel,
        document_id: documentId,
        input_tokens: payload.tokenEstimate,
        output_tokens: 0,
        estimated_cost_usd: indexCostUsd,
        latency_ms: Date.now() - startMs,
        status: 'ok',
      },
      config
    );

    await appendProcessingEvent(
      {
        document_id: documentId,
        stage: 'index_sync',
        level: 'info',
        message: `Indexed v${doc.version_number || 1} (${payload.publishedPages.length} page(s), ~${payload.tokenEstimate} tokens) into ${storeInfo.provider}.`,
      },
      config
    );

    invalidateArchiveCaches();

    await appendAuditLog(
      {
        actor_email: actorEmail,
        action: 'index.sync_document',
        resource_type: 'document',
        resource_id: documentId,
        details: {
          store_id: storeInfo.storeId,
          provider_document_id: providerDocumentId,
          version: doc.version_number || 1,
        },
      },
      config
    );

    return {
      ok: true,
      documentId,
      storeId: storeInfo.storeId,
      providerDocumentId,
      tokenEstimate: payload.tokenEstimate,
      costEstimateUsd: indexCostUsd,
    };
  } catch (err) {
    await updateSearchIndexRecord(
      indexRecord.id,
      { status: 'failed', last_error: err.message },
      config
    );
    await updateDocumentRecord(documentId, { indexing_status: 'failed' }, config);
    await appendProcessingEvent(
      {
        document_id: documentId,
        stage: 'index_sync',
        level: 'error',
        message: `Search indexing failed: ${err.message}`,
      },
      config
    );
    return { ok: false, documentId, error: err.message };
  }
}

/**
 * Rebuilds the entire search index from approved PostgreSQL/storage records
 * WITHOUT repeating OCR. Also purges any stale index entries for unpublished documents.
 */
export async function rebuildEntireSearchIndex({
  actorEmail = 'system',
  config = getAskFredConfig(),
} = {}) {
  const storeInfo = await ensureFileSearchStore(config);
  const cleanup = await cleanupDuplicateFileSearchStores(storeInfo.storeId, config);

  const approvedCorpus = await listApprovedPublishedCorpus({}, config);
  const approvedIds = new Set(approvedCorpus.map((c) => c.document.id));

  // Purge any indexed records whose documents are no longer approved/published
  const allIndexRecords = await listSearchIndexRecords(null, config);
  const orphanedDocIds = new Set(
    allIndexRecords
      .filter((r) => r.status === 'indexed' && !approvedIds.has(r.document_id))
      .map((r) => r.document_id)
  );

  for (const orphanId of orphanedDocIds) {
    await removeDocumentFromIndex(orphanId, { actorEmail, config });
  }

  const results = [];
  for (const entry of approvedCorpus) {
    if (entry.pages.length === 0) continue;
    const res = await indexDocument(entry.document.id, { actorEmail, config });
    results.push(res);
  }

  invalidateArchiveCaches();

  await appendAuditLog(
    {
      actor_email: actorEmail,
      action: 'index.rebuild_all',
      resource_type: 'archive',
      details: {
        indexed_count: results.filter((r) => r.ok).length,
        failed_count: results.filter((r) => !r.ok).length,
        orphans_removed: orphanedDocIds.size,
      },
    },
    config
  );

  return {
    ok: results.every((r) => r.ok),
    totalProcessed: results.length,
    succeeded: results.filter((r) => r.ok).length,
    failed: results.filter((r) => !r.ok).length,
    orphansRemoved: orphanedDocIds.size,
    duplicateStoresDeleted: cleanup.deleted,
    results,
  };
}

/**
 * Local mock semantic/keyword retrieval over the mock File Search Store
 * so Phase 2 retrieval & citation validation can be tested deterministically offline.
 */
export function queryMockFileSearchStore(question, { topK = 6, config = getAskFredConfig() } = {}) {
  const store = readMockStore(config);
  const docs = Object.values(store.documents || {});
  if (docs.length === 0) return [];

  const stopWords = new Set([
    'the', 'and', 'for', 'with', 'that', 'this', 'from', 'what', 'who', 'when',
    'where', 'why', 'how', 'was', 'were', 'are', 'about', 'into', 'does', 'did',
    'have', 'has', 'had', 'say', 'says', 'tell', 'there', 'their', 'they', 'them',
    'which', 'between', 'can', 'could', 'would', 'should', 'any', 'all', 'been',
    'archive', 'file', 'files', 'document', 'documents', 'record', 'records',
    'mention', 'mentions', 'mentioned', 'reveal', 'details', 'happened', 'occurred',
    'describe', 'disagree', 'compare', 'connect', 'connections', 'exist', 'involve',
    'listed', 'regarding', 'under', 'during', 'over', 'whether', 'much', 'many',
  ]);

  const terms = String(question || '')
    .toLowerCase()
    .replace(/[^a-z0-9$\s-]/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length >= 2 && !stopWords.has(t));

  if (terms.length === 0) return [];

  const questionYears = terms.filter((t) => /^(19|20)\d{2}$/.test(t));

  const scoredChunks = [];
  const minRequiredMatches = terms.length >= 3 ? Math.max(2, Math.ceil(terms.length * 0.4)) : 1;

  for (const doc of docs) {
    for (const page of doc.pages || []) {
      const hay = `${doc.displayTitle} ${doc.documentDateRaw || ''} ${page.text}`.toLowerCase();

      // If the question asks about a specific year, require at least one requested year to appear
      if (questionYears.length > 0 && !questionYears.some((y) => hay.includes(y))) {
        continue;
      }

      let score = 0;
      const matchedTerms = [];
      for (const term of terms) {
        const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const wordRx = new RegExp(`\\b${escaped}\\b`, 'i');
        if (wordRx.test(hay)) {
          score += term.length >= 5 ? 2.5 : 1.5;
          matchedTerms.push(term);
        }
      }
      if (matchedTerms.length >= minRequiredMatches && score > 0) {
        scoredChunks.push({
          score,
          matchedTerms,
          documentId: doc.documentId,
          providerDocumentId: doc.providerDocumentId,
          displayTitle: doc.displayTitle,
          documentDateRaw: doc.documentDateRaw,
          sourceClassification: doc.sourceClassification,
          pageId: page.pageId,
          pageNumber: page.pageNumber,
          text: page.text,
          marker: `[[DOC_ID:${doc.documentId} | PAGE_NUM:${page.pageNumber} | PAGE_ID:${page.pageId}]]`,
        });
      }
    }
  }

  scoredChunks.sort((a, b) => b.score - a.score);
  return scoredChunks.slice(0, topK);
}

export async function getSearchIndexStatus(config = getAskFredConfig()) {
  const storeInfo = await ensureFileSearchStore(config);
  const records = await listSearchIndexRecords(null, config);
  const approvedCorpus = await listApprovedPublishedCorpus({}, config);

  const indexedDocs = approvedCorpus.filter((c) => c.document.indexing_status === 'indexed').length;
  const pendingDocs = approvedCorpus.filter((c) => c.document.indexing_status !== 'indexed').length;

  return {
    storeId: storeInfo.storeId,
    provider: storeInfo.provider,
    embeddingModel: config.gemini.embeddingModel,
    approvedPublishedCount: approvedCorpus.length,
    indexedCount: indexedDocs,
    pendingOrStaleCount: pendingDocs,
    recentRecords: records.slice(0, 25),
  };
}
