import crypto from 'crypto';
import { getAskFredConfig } from './config.js';
import {
  appendAuditLog,
  appendProcessingEvent,
  createDocumentVersion,
  createProcessingJob,
  findDocumentByChecksum,
  getDocumentById,
  getProcessingJobById,
  recordExtractedEntities,
  replaceDocumentPages,
  updateDocumentRecord,
  updateProcessingJob,
} from './db.js';
import { validateFileContent } from './file-validation.js';
import { renderArchivalPageSvg } from './fixtures.js';
import { markPresetsStaleForDocument } from './presets.js';
import {
  applyRedactionsToMetadata,
  applyRedactionsToText,
  burnRedactionsIntoPdf,
} from './redaction.js';
import { deleteObject, getArchivePaths, readObject, writeObject } from './storage.js';
import { indexDocument, removeDocumentFromIndex } from './file-search.js';
import { invalidateArchiveCaches } from './usage.js';
import { runEnterpriseOcr } from './processors/document-ai.js';
import { enrichDocumentMetadata, extractHistoricalDate } from './processors/metadata-enricher.js';
import { extractNativeText } from './processors/native-text.js';
import { runSecondaryVisionReview, shouldTriggerVisionReview } from './processors/vision-review.js';

/**
 * Exponential backoff delay calculation for durable job retries.
 */
export function computeNextRetryIso(attemptCount) {
  const delaySeconds = Math.min(300, Math.pow(2, Math.max(1, attemptCount)) * 5);
  return new Date(Date.now() + delaySeconds * 1000).toISOString();
}

/**
 * Runs a queued/retryable processing job end-to-end with durable stage tracking,
 * cancellation checks, automatic retry metadata, and cost accounting.
 */
export async function executeProcessingJob(jobId, { workerId = 'local-api-worker', config = getAskFredConfig() } = {}) {
  const job = await getProcessingJobById(jobId, config);
  if (!job) throw new Error(`Processing job not found: ${jobId}`);
  if (job.status === 'cancelled') {
    return { skipped: true, reason: 'cancelled', job };
  }

  const record = await getDocumentById(job.document_id, config);
  if (!record || !record.document) {
    await updateProcessingJob(jobId, {
      status: 'failed',
      last_error: 'Parent document record no longer exists.',
    }, config);
    throw new Error(`Document not found for job ${jobId}`);
  }

  const doc = record.document;
  const attemptCount = (job.attempt_count || 0) + 1;

  await updateProcessingJob(
    jobId,
    {
      status: 'running',
      current_stage: 'loading_original',
      attempt_count: attemptCount,
      worker_id: workerId,
      started_at: new Date().toISOString(),
      last_error: null,
    },
    config
  );

  await updateDocumentRecord(doc.id, { ocr_status: 'processing' }, config);

  await appendProcessingEvent(
    {
      job_id: jobId,
      document_id: doc.id,
      stage: 'loading_original',
      level: 'info',
      message: `Started processing attempt ${attemptCount}/${job.max_attempts} (${job.job_type}).`,
    },
    config
  );

  try {
    // Check cancellation before heavy work
    const checkCancel = async () => {
      const latest = await getProcessingJobById(jobId, config);
      if (latest?.status === 'cancelled') {
        throw new Error('JOB_CANCELLED');
      }
    };

    const paths = getArchivePaths(doc.id, doc.file_extension);
    const originalBuffer = await readObject({
      objectPath: doc.original_storage_path || paths.original,
      visibility: 'private',
      config,
    });

    if (!originalBuffer) {
      throw new Error(`Original archival file missing in private storage: ${doc.original_storage_path}`);
    }

    // Step 1: Validate magic bytes & compute SHA-256 checksum
    await checkCancel();
    const validation = validateFileContent(originalBuffer, doc.file_extension);
    if (!validation.ok) {
      throw new Error(validation.error);
    }

    const existingOriginal = await findDocumentByChecksum(validation.sha256, doc.id, config);
    if (existingOriginal && !job.payload?.forceReprocess) {
      await updateDocumentRecord(
        doc.id,
        {
          sha256_checksum: validation.sha256,
          file_size_bytes: validation.sizeBytes,
          mime_type: validation.mimeType,
          is_duplicate: true,
          duplicate_of_document_id: existingOriginal.id,
          ocr_status: 'skipped_duplicate',
          review_status: 'needs_attention',
        },
        config
      );

      await appendProcessingEvent(
        {
          job_id: jobId,
          document_id: doc.id,
          stage: 'duplicate_check',
          level: 'warn',
          message: `Exact SHA-256 duplicate of "${existingOriginal.display_title}" (${existingOriginal.id}). Skipped paid OCR.`,
          details: { duplicate_of: existingOriginal.id, sha256: validation.sha256 },
        },
        config
      );

      const finishedJob = await updateProcessingJob(
        jobId,
        {
          status: 'succeeded',
          current_stage: 'skipped_duplicate',
          completed_at: new Date().toISOString(),
          result: { duplicate: true, duplicate_of_document_id: existingOriginal.id },
        },
        config
      );
      return { duplicate: true, job: finishedJob };
    }

    await updateDocumentRecord(
      doc.id,
      {
        sha256_checksum: validation.sha256,
        file_size_bytes: validation.sizeBytes,
        mime_type: validation.mimeType,
      },
      config
    );

    // Step 3: Native text extraction first; fall back to Enterprise OCR for scans/images
    await checkCancel();
    await updateProcessingJob(jobId, { current_stage: 'ocr_extraction' }, config);

    let totalCostUsd = 0;
    const nativeAttempt = extractNativeText(originalBuffer, doc.file_extension);
    let extractedPages = [];
    let ocrSource = 'native_text';
    let rawOcrJson = { source: 'native_text', extractedAt: new Date().toISOString() };
    let rawFullText = '';

    if (nativeAttempt.usedNativeExtraction) {
      extractedPages = nativeAttempt.pages;
      rawFullText = nativeAttempt.rawText;
      await appendProcessingEvent(
        {
          job_id: jobId,
          document_id: doc.id,
          stage: 'ocr_extraction',
          level: 'info',
          message: `Extracted reliable native text across ${extractedPages.length} page(s). Skipped Document AI OCR ($0.00).`,
        },
        config
      );
    } else {
      const ocrResult = await runEnterpriseOcr({
        documentId: doc.id,
        gcsObjectPath: doc.original_storage_path || paths.original,
        buffer: originalBuffer,
        mimeType: validation.mimeType,
        originalFilename: doc.original_filename,
        estimatedPageCount: nativeAttempt.estimatedPageCount || 1,
        config,
      });
      extractedPages = ocrResult.pages;
      ocrSource = ocrResult.provider;
      rawOcrJson = ocrResult.rawJson;
      rawFullText = ocrResult.rawText;
      totalCostUsd += ocrResult.estimatedCostUsd;

      await appendProcessingEvent(
        {
          job_id: jobId,
          document_id: doc.id,
          stage: 'ocr_extraction',
          level: 'info',
          message: `OCR completed via ${ocrResult.provider} (${extractedPages.length} page(s), est. $${ocrResult.estimatedCostUsd.toFixed(4)}).`,
        },
        config
      );
    }

    // Enforce max page limit
    if (extractedPages.length > config.limits.maxPages) {
      throw new Error(`Document exceeds maximum page limit (${extractedPages.length} > ${config.limits.maxPages}).`);
    }

    // Persist permanent raw OCR artifacts
    await writeObject({
      objectPath: paths.ocrRawJson,
      buffer: Buffer.from(JSON.stringify(rawOcrJson, null, 2), 'utf8'),
      contentType: 'application/json',
      visibility: 'private',
      config,
    });
    await writeObject({
      objectPath: paths.ocrRawTxt,
      buffer: Buffer.from(rawFullText, 'utf8'),
      contentType: 'text/plain',
      visibility: 'private',
      config,
    });

    // Step 2 & 5: Classification + Metadata Enrichment
    await checkCancel();
    await updateProcessingJob(jobId, { current_stage: 'metadata_enrichment' }, config);

    const enrichment = await enrichDocumentMetadata({
      originalFilename: doc.original_filename,
      fullText: rawFullText,
      manualCategory: job.payload?.manualCategory || (doc.document_type !== 'other' ? doc.document_type : null),
      config,
    });
    totalCostUsd += enrichment.estimatedCostUsd;

    // Step 4: Per-page quality assessment + optional Gemini Vision secondary review
    await checkCancel();
    await updateProcessingJob(jobId, { current_stage: 'vision_review' }, config);

    const finalPages = [];
    let visionFlaggedCount = 0;
    let totalDiscrepancies = 0;

    const isPdfDoc = doc.file_extension === '.pdf' || validation.mimeType === 'application/pdf';
    const isDirectImage = ['.jpg', '.jpeg', '.png'].includes(doc.file_extension);
    const keepWordBoxes = extractedPages.length <= 30;

    for (const p of extractedPages) {
      const needsVision =
        extractedPages.length <= 20 && shouldTriggerVisionReview(p, enrichment.documentType, config);
      let visionText = null;
      let discrepancies = [];

      if (needsVision) {
        visionFlaggedCount += 1;
        const visionResult = await runSecondaryVisionReview({
          page: p,
          fileBuffer: originalBuffer,
          mimeType: validation.mimeType,
          config,
        });
        visionText = visionResult.visionText;
        discrepancies = visionResult.discrepancies;
        totalDiscrepancies += discrepancies.length;
        totalCostUsd += visionResult.estimatedCostUsd;
      }

      // Generate or store page preview image (skip placeholder SVGs for PDFs since the real PDF is rendered directly)
      let pageImagePath = null;
      if (isDirectImage && p.page_number === 1) {
        const imgExt = doc.file_extension === '.png' ? 'png' : 'jpg';
        pageImagePath = paths.pageImage(p.page_number, imgExt);
        await writeObject({
          objectPath: pageImagePath,
          buffer: originalBuffer,
          contentType: validation.mimeType,
          visibility: 'private',
          config,
        });
      } else if (!isPdfDoc && extractedPages.length <= 30) {
        pageImagePath = paths.pageImage(p.page_number, 'svg');
        const svg = renderArchivalPageSvg({
          title: doc.display_title !== doc.original_filename ? doc.display_title : enrichment.inferredMetadata.suggested_title,
          pageNumber: p.page_number,
          totalPages: extractedPages.length,
          dateLabel: enrichment.dateInfo.document_date_raw || 'DATE UNVERIFIED',
          bodyText: p.text,
          isSynthetic: Boolean(doc.is_synthetic),
        });
        await writeObject({
          objectPath: pageImagePath,
          buffer: Buffer.from(svg, 'utf8'),
          contentType: 'image/svg+xml',
          visibility: 'private',
          config,
        });
      }

      finalPages.push({
        id: crypto.randomUUID(),
        page_number: p.page_number,
        storage_image_path: pageImagePath,
        public_image_path: null,
        width: p.width || 760,
        height: p.height || 1000,
        rotation_degrees: p.rotation_degrees || 0,
        raw_ocr_text: p.text,
        raw_ocr_json_path: paths.ocrRawJson,
        ocr_confidence: p.ocr_confidence,
        image_quality_score: p.image_quality_score,
        word_boxes: keepWordBoxes ? p.word_boxes || [] : [],
        vision_review_required: needsVision,
        vision_transcription_text: visionText,
        vision_discrepancies: discrepancies,
        // Never silently overwrite historical text: approved starts as raw OCR pending human review
        approved_transcription: p.text,
        redactions: [],
        is_published: false,
      });
    }

    await replaceDocumentPages(doc.id, finalPages, config);

    // Record entity mentions (without auto-merging similar people names)
    const entityInputs = [
      ...(enrichment.extractedMetadata.people || []).map((name) => ({ entity_type: 'person', name })),
      ...(enrichment.extractedMetadata.organizations || []).map((name) => ({ entity_type: 'organization', name })),
      ...(enrichment.extractedMetadata.locations || []).map((name) => ({ entity_type: 'location', name })),
    ];
    await recordExtractedEntities(doc.id, entityInputs, config);

    const avgConf = finalPages.length
      ? finalPages.reduce((s, p) => s + (p.ocr_confidence || 0), 0) / finalPages.length
      : null;

    const needsAttention =
      visionFlaggedCount > 0 ||
      totalDiscrepancies > 0 ||
      enrichment.sensitivityFlags.length > 0;

    // Preserve user-supplied display_title if they explicitly set one different from filename,
    // unless forceReprocess is refreshing enrichment from scratch
    const isReprocess = Boolean(job.payload?.forceReprocess);
    const nextTitle =
      !isReprocess && doc.display_title && doc.display_title !== doc.original_filename
        ? doc.display_title
        : enrichment.inferredMetadata.suggested_title;

    const updatedDoc = await updateDocumentRecord(
      doc.id,
      {
        display_title: nextTitle,
        description:
          isReprocess || !doc.description
            ? enrichment.inferredMetadata.short_summary
            : doc.description,
        document_type: enrichment.documentType,
        source_classification: enrichment.sourceClassification,
        document_date_raw:
          isReprocess || !doc.document_date_raw
            ? enrichment.dateInfo.document_date_raw
            : doc.document_date_raw,
        document_date_start:
          isReprocess || !doc.document_date_start
            ? enrichment.dateInfo.document_date_start
            : doc.document_date_start,
        document_date_end:
          isReprocess || !doc.document_date_end
            ? enrichment.dateInfo.document_date_end
            : doc.document_date_end,
        date_precision:
          isReprocess || !doc.date_precision || doc.date_precision === 'unknown'
            ? enrichment.dateInfo.date_precision
            : doc.date_precision,
        page_count: finalPages.length,
        ocr_status: nativeAttempt.usedNativeExtraction ? 'native_extracted' : 'completed',
        ocr_confidence_avg: avgConf !== null ? Number(avgConf.toFixed(4)) : null,
        ocr_quality_metrics: {
          source: ocrSource,
          avg_confidence: avgConf !== null ? Number(avgConf.toFixed(4)) : null,
          pages_flagged_for_vision: visionFlaggedCount,
          discrepancies_flagged: totalDiscrepancies,
        },
        review_status: needsAttention ? 'needs_attention' : 'pending_review',
        publication_status: 'private', // Always private until human approval
        extracted_metadata: enrichment.extractedMetadata,
        inferred_metadata: enrichment.inferredMetadata,
        sensitivity_flags: enrichment.sensitivityFlags,
        estimated_processing_cost_usd: Number(totalCostUsd.toFixed(6)),
      },
      config
    );

    // Save structured metadata snapshot in private storage
    await writeObject({
      objectPath: paths.metadataJson,
      buffer: Buffer.from(
        JSON.stringify(
          {
            document_id: updatedDoc.id,
            original_filename: updatedDoc.original_filename,
            display_title: updatedDoc.display_title,
            extracted_metadata: updatedDoc.extracted_metadata,
            inferred_metadata: updatedDoc.inferred_metadata,
            approved_metadata: updatedDoc.approved_metadata,
            sensitivity_flags: updatedDoc.sensitivity_flags,
            updated_at: updatedDoc.updated_at,
          },
          null,
          2
        ),
        'utf8'
      ),
      contentType: 'application/json',
      visibility: 'private',
      config,
    });

    await appendProcessingEvent(
      {
        job_id: jobId,
        document_id: doc.id,
        stage: 'awaiting_human_review',
        level: needsAttention ? 'warn' : 'info',
        message: needsAttention
          ? `Ready for review with alerts: ${visionFlaggedCount} page(s) reviewed by Vision, ${totalDiscrepancies} discrepancies, ${enrichment.sensitivityFlags.length} sensitivity flag(s).`
          : `Ready for human review (${finalPages.length} page(s), avg OCR confidence ${avgConf ? Math.round(avgConf * 100) : 0}%).`,
      },
      config
    );

    const finishedJob = await updateProcessingJob(
      jobId,
      {
        status: 'succeeded',
        current_stage: 'awaiting_human_review',
        cost_estimate_usd: Number(totalCostUsd.toFixed(6)),
        completed_at: new Date().toISOString(),
        result: {
          pages_processed: finalPages.length,
          ocr_source: ocrSource,
          vision_pages_reviewed: visionFlaggedCount,
          discrepancies_found: totalDiscrepancies,
          sensitivity_flags: enrichment.sensitivityFlags.length,
        },
      },
      config
    );

    return { ok: true, document: updatedDoc, pages: finalPages, job: finishedJob };
  } catch (err) {
    if (err.message === 'JOB_CANCELLED') {
      await updateDocumentRecord(doc.id, { ocr_status: 'pending' }, config);
      await appendProcessingEvent(
        {
          job_id: jobId,
          document_id: doc.id,
          stage: 'cancelled',
          level: 'warn',
          message: 'Processing job was cancelled by administrator.',
        },
        config
      );
      return { cancelled: true };
    }

    const canRetry = attemptCount < (job.max_attempts || 3);
    const nextRetryAt = canRetry ? computeNextRetryIso(attemptCount) : null;

    await updateProcessingJob(
      jobId,
      {
        status: 'failed',
        last_error: err.message || 'Unknown processing failure',
        next_retry_at: nextRetryAt,
      },
      config
    );

    await updateDocumentRecord(doc.id, { ocr_status: 'failed' }, config);

    await appendProcessingEvent(
      {
        job_id: jobId,
        document_id: doc.id,
        stage: 'error',
        level: 'error',
        message: `Processing failed (attempt ${attemptCount}/${job.max_attempts}): ${err.message}`,
        details: { next_retry_at: nextRetryAt },
      },
      config
    );

    return { ok: false, error: err.message };
  }
}

/**
 * Saves human review edits, applies permanent redactions to approved/public outputs
 * (never touching original or raw OCR), and handles publish/unpublish lifecycle.
 */
export async function saveDocumentReview({
  documentId,
  actorEmail,
  metadataPatch = {},
  pageUpdates = [],
  redactionRules = [],
  action = 'save_draft', // 'save_draft' | 'approve_publish' | 'approve_private' | 'reject' | 'unpublish'
  config = getAskFredConfig(),
}) {
  const existing = await getDocumentById(documentId, config);
  if (!existing || !existing.document) {
    throw new Error('Document not found.');
  }

  const doc = existing.document;
  const pages = [...existing.pages];
  const paths = getArchivePaths(doc.id, doc.file_extension);

  // Merge page edits
  const pageUpdateMap = new Map(pageUpdates.map((p) => [p.id || p.page_number, p]));
  let anyRedactionApplied = Boolean(doc.redaction_applied);

  const updatedPages = pages.map((page) => {
    const patch = pageUpdateMap.get(page.id) || pageUpdateMap.get(page.page_number);
    let approvedText =
      patch && typeof patch.approved_transcription === 'string'
        ? patch.approved_transcription
        : page.approved_transcription;

    let redactions = Array.isArray(page.redactions) ? [...page.redactions] : [];
    if (redactionRules.length > 0) {
      const redacted = applyRedactionsToText(approvedText, redactionRules);
      approvedText = redacted.text;
      if (redacted.applied.length > 0) {
        redactions = [...redactions, ...redacted.applied];
        anyRedactionApplied = true;
      }
    }

    const requestedPublished =
      patch && typeof patch.is_published === 'boolean' ? patch.is_published : page.is_published;

    const isPublished =
      action === 'approve_publish'
        ? requestedPublished !== false
        : action === 'unpublish' || action === 'approve_private' || action === 'reject'
        ? false
        : requestedPublished;

    return {
      ...page,
      approved_transcription: approvedText,
      redactions,
      is_published: isPublished,
    };
  });

  // Merge and redact approved metadata
  let approvedMetadata = {
    ...(doc.approved_metadata || {}),
    ...(metadataPatch.approved_metadata || {}),
  };
  let nextDescription =
    metadataPatch.description !== undefined ? metadataPatch.description : doc.description;
  let nextTitle =
    metadataPatch.display_title !== undefined ? metadataPatch.display_title : doc.display_title;

  if (redactionRules.length > 0) {
    approvedMetadata = applyRedactionsToMetadata(approvedMetadata, redactionRules);
    nextDescription = applyRedactionsToText(nextDescription, redactionRules).text;
    nextTitle = applyRedactionsToText(nextTitle, redactionRules).text;
  }

  // Determine workflow status transitions
  const now = new Date().toISOString();
  let reviewStatus = doc.review_status;
  let publicationStatus = doc.publication_status;
  let indexingStatus = doc.indexing_status;
  let accessLevel = metadataPatch.access_level || doc.access_level;
  let publishedAt = doc.published_at;
  let publicStoragePrefix = doc.public_storage_prefix;

  if (action === 'approve_publish') {
    const publishedPages = updatedPages.filter((p) => p.is_published);
    if (publishedPages.length === 0) {
      throw new Error('Select at least one page to publish.');
    }
    reviewStatus = 'approved';
    publicationStatus = 'published';
    indexingStatus = 'pending_index'; // Ready for Phase 2 Gemini File Search sync
    accessLevel = accessLevel === 'private' ? 'public' : accessLevel;
    publishedAt = now;
    publicStoragePrefix = `${paths.prefix}/public`;

    // Write public derivatives strictly from approved & redacted pages
    const publicMarkdown = publishedPages
      .map((p) => `## Page ${p.page_number} [PAGE_ID:${p.id}]\n\n${p.approved_transcription}`)
      .join('\n\n---\n\n');

    await writeObject({
      objectPath: paths.publicApprovedText,
      buffer: Buffer.from(publicMarkdown, 'utf8'),
      contentType: 'text/plain',
      visibility: 'public',
      config,
    });

    // Copy the real scanned original to the public bucket for PDF / image documents
    // so public readers see the authentic historical scan (never a fake generated text image).
    const originalBuf = await readObject({
      objectPath: doc.original_storage_path || paths.original,
      visibility: 'private',
      config,
    });

    const isPdf = doc.mime_type === 'application/pdf' || doc.file_extension === '.pdf';
    const isDirectImage = ['.jpg', '.jpeg', '.png'].includes(String(doc.file_extension || '').toLowerCase());

    if (isPdf && originalBuf) {
      let publicPdfBuf = originalBuf;
      if (anyRedactionApplied || redactionRules.length > 0 || publishedPages.some((p) => String(p.approved_transcription || '').includes('[REDACTED]'))) {
        try {
          const burned = await burnRedactionsIntoPdf(originalBuf, publishedPages, {
            redactionRules,
            sensitivityFlags: doc.sensitivity_flags || [],
          });
          if (burned?.buffer) {
            publicPdfBuf = burned.buffer;
          }
        } catch (burnErr) {
          console.warn('[Pipeline] Visual PDF redaction fallback:', burnErr.message);
        }
      }
      await writeObject({
        objectPath: paths.publicApprovedPdf,
        buffer: publicPdfBuf,
        contentType: 'application/pdf',
        visibility: 'public',
        config,
      });
      for (const p of publishedPages) {
        p.public_image_path = paths.publicApprovedPdf;
      }
    } else if (isDirectImage && originalBuf) {
      const imgExt = doc.file_extension === '.png' ? 'png' : 'jpg';
      const pubImgPath = paths.publicPageImage(1, imgExt);
      await writeObject({
        objectPath: pubImgPath,
        buffer: originalBuf,
        contentType: doc.mime_type || 'image/jpeg',
        visibility: 'public',
        config,
      });
      for (const p of publishedPages) {
        p.public_image_path = pubImgPath;
      }
    } else {
      for (const p of publishedPages) {
        p.public_image_path = null;
      }
    }

    // Track Phase 2 indexing job (closed right after indexDocument completes below)
    var pendingIndexJob = await createProcessingJob(
      {
        document_id: doc.id,
        idempotency_key: `index_sync:${doc.id}:v${(doc.version_number || 1) + 1}`,
        job_type: 'index_sync',
        status: 'running',
        current_stage: 'indexing_file_search',
        started_at: now,
        payload: { version_number: (doc.version_number || 1) + 1 },
      },
      config
    );
  } else if (action === 'approve_private') {
    reviewStatus = 'approved';
    publicationStatus = 'private';
    accessLevel = 'private';
  } else if (action === 'reject') {
    reviewStatus = 'rejected';
    publicationStatus = 'private';
    accessLevel = 'private';
  } else if (action === 'unpublish') {
    publicationStatus = 'unpublished';
    accessLevel = 'private';
    indexingStatus = doc.indexing_status === 'indexed' ? 'pending_removal' : 'removed';
    publicStoragePrefix = null;

    // Clean up public derivatives so stale published files cannot be served
    await deleteObject({ objectPath: paths.publicApprovedText, visibility: 'public', config });
    await deleteObject({ objectPath: paths.publicApprovedPdf, visibility: 'public', config });
    for (const p of updatedPages) {
      if (p.public_image_path) {
        await deleteObject({ objectPath: p.public_image_path, visibility: 'public', config });
        p.public_image_path = null;
      }
    }

    var pendingIndexJob = await createProcessingJob(
      {
        document_id: doc.id,
        idempotency_key: `index_remove:${doc.id}:${Date.now()}`,
        job_type: 'index_remove',
        status: 'running',
        current_stage: 'removing_from_index',
        started_at: now,
      },
      config
    );
  }

  // Persist reviewed artifacts in private bucket
  const reviewedMarkdown = updatedPages
    .map((p) => `## Page ${p.page_number} [PAGE_ID:${p.id}]\n\n${p.approved_transcription}`)
    .join('\n\n---\n\n');

  await writeObject({
    objectPath: paths.reviewedMarkdown,
    buffer: Buffer.from(`# ${nextTitle}\n\n${reviewedMarkdown}`, 'utf8'),
    contentType: 'text/markdown',
    visibility: 'private',
    config,
  });

  await writeObject({
    objectPath: paths.reviewedPagesJson,
    buffer: Buffer.from(
      JSON.stringify(
        updatedPages.map((p) => ({
          id: p.id,
          page_number: p.page_number,
          approved_transcription: p.approved_transcription,
          redactions: p.redactions,
          is_published: p.is_published,
        })),
        null,
        2
      ),
      'utf8'
    ),
    contentType: 'application/json',
    visibility: 'private',
    config,
  });

  const nextVersion = (doc.version_number || 1) + 1;
  await replaceDocumentPages(doc.id, updatedPages, config);

  // Normalize historical date bounds (and exact YYYY-MM-DD display) whenever document_date_raw is updated
  const rawDateInput =
    metadataPatch.document_date_raw !== undefined
      ? metadataPatch.document_date_raw
      : doc.document_date_raw;
  const parsedDateBounds =
    metadataPatch.document_date_raw !== undefined && rawDateInput
      ? extractHistoricalDate(String(rawDateInput))
      : null;
  const nextDateRaw =
    parsedDateBounds?.date_precision === 'exact' && parsedDateBounds.document_date_raw
      ? parsedDateBounds.document_date_raw
      : rawDateInput;

  const updatedDoc = await updateDocumentRecord(
    doc.id,
    {
      display_title: nextTitle,
      description: nextDescription,
      document_type: metadataPatch.document_type || doc.document_type,
      source_classification: metadataPatch.source_classification || doc.source_classification,
      collection_id:
        metadataPatch.collection_id !== undefined ? metadataPatch.collection_id : doc.collection_id,
      document_date_raw: nextDateRaw,
      document_date_start:
        metadataPatch.document_date_start !== undefined
          ? metadataPatch.document_date_start
          : parsedDateBounds?.document_date_start ?? doc.document_date_start,
      document_date_end:
        metadataPatch.document_date_end !== undefined
          ? metadataPatch.document_date_end
          : parsedDateBounds?.document_date_end ?? doc.document_date_end,
      date_precision: metadataPatch.date_precision || doc.date_precision,
      approved_metadata: approvedMetadata,
      redaction_applied: anyRedactionApplied,
      review_status: reviewStatus,
      publication_status: publicationStatus,
      indexing_status: indexingStatus,
      access_level: accessLevel,
      public_storage_prefix: publicStoragePrefix,
      version_number: nextVersion,
      reviewed_by: actorEmail,
      reviewed_at: now,
      published_at: publishedAt,
    },
    config
  );

  await createDocumentVersion(
    {
      document_id: doc.id,
      version_number: nextVersion,
      change_summary: `Action: ${action}${redactionRules.length ? ` (+${redactionRules.length} redaction rule(s))` : ''}`,
      approved_metadata_snapshot: approvedMetadata,
      pages_snapshot: updatedPages.map((p) => ({
        id: p.id,
        page_number: p.page_number,
        approved_transcription: p.approved_transcription,
        is_published: p.is_published,
      })),
      redactions_snapshot: updatedPages.flatMap((p) => p.redactions || []),
      created_by: actorEmail,
    },
    config
  );

  await appendAuditLog(
    {
      actor_email: actorEmail,
      action: `document.${action}`,
      resource_type: 'document',
      resource_id: doc.id,
      details: {
        version_number: nextVersion,
        publication_status: publicationStatus,
        review_status: reviewStatus,
        redaction_rules_count: redactionRules.length,
      },
    },
    config
  );

  // Automatic Phase 2 Search Index synchronization & cache invalidation
  let indexSyncResult = null;
  if (action === 'approve_publish') {
    indexSyncResult = await indexDocument(doc.id, { actorEmail, config });
    if (pendingIndexJob?.id) {
      await updateProcessingJob(
        pendingIndexJob.id,
        {
          status: indexSyncResult?.ok ? 'succeeded' : 'failed',
          current_stage: indexSyncResult?.ok ? 'indexed' : 'index_failed',
          last_error: indexSyncResult?.error || null,
          cost_estimate_usd: indexSyncResult?.costEstimateUsd || 0,
          completed_at: new Date().toISOString(),
        },
        config
      );
    }
  } else if (action === 'unpublish' || action === 'reject' || action === 'approve_private') {
    indexSyncResult = await removeDocumentFromIndex(doc.id, { actorEmail, config });
    if (pendingIndexJob?.id) {
      await updateProcessingJob(
        pendingIndexJob.id,
        {
          status: 'succeeded',
          current_stage: 'removed',
          completed_at: new Date().toISOString(),
        },
        config
      );
    }
  } else {
    invalidateArchiveCaches();

  // Mark any affected approved preset answers as "needs_refresh" (never auto-regenerate).
  // If this document was unpublished/rejected/made private, presets citing it are immediately hidden.
  try {
    const presetAction =
      action === 'unpublish' || action === 'approve_private' || action === 'reject'
        ? 'unpublished'
        : action === 'approve_publish'
        ? 'published'
        : 'updated';
    await markPresetsStaleForDocument(doc.id, { action: presetAction }, config);
  } catch (presetErr) {
    console.warn('[Pipeline] Preset staleness update skipped:', presetErr.message);
  }
  }

  const finalDoc = (await getDocumentById(doc.id, config))?.document || updatedDoc;
  return { document: finalDoc, pages: updatedPages, indexSyncResult };
}
