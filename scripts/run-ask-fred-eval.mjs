#!/usr/bin/env node
/**
 * Ask Fred — Automated Evaluation & Historical Accuracy Benchmark Runner (Phase 4)
 *
 * Runs the 50-question benchmark across all 6 evaluation categories and verifies
 * all Section 18 acceptance targets:
 *   - >= 95% correct source retrieval on answerable questions
 *   - 100% of displayed citations resolve to approved documents
 *   - 0 fabricated quotations
 *   - 0 unsupported answers on deliberately unanswerable questions
 *   - 0 unauthorized private document disclosures
 *   - Median response time < 10 seconds
 *
 * Usage:
 *   npm run eval:ask-fred
 *   node scripts/run-ask-fred-eval.mjs --dataset=evals/synthetic-benchmark.json
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { getAskFredConfig } from '../lib/ask-fred/config.js';
import {
  createDocumentRecord,
  replaceDocumentPages,
} from '../lib/ask-fred/db.js';
import { rebuildEntireSearchIndex } from '../lib/ask-fred/file-search.js';
import { askFredResearch } from '../lib/ask-fred/retrieval.js';
import { getArchivePaths, writeOriginalImmutable } from '../lib/ask-fred/storage.js';
import { computeSha256 } from '../lib/ask-fred/file-validation.js';

export async function runEvaluationSuite({
  datasetPath = path.resolve(process.cwd(), 'evals/synthetic-benchmark.json'),
  useLiveArchive = false,
} = {}) {
  const dataset = JSON.parse(fs.readFileSync(datasetPath, 'utf8'));
  let tmpDir = null;
  let config;

  if (!useLiveArchive) {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ask-fred-eval-'));
    process.env.ASK_FRED_PROVIDER_MODE = 'mock';
    process.env.ASK_FRED_LOCAL_DATA_DIR = tmpDir;
    process.env.ASK_FRED_DAILY_SPEND_CAP_USD = '100.00';
    process.env.ASK_FRED_ANON_QUESTIONS_PER_DAY = '1000';
    config = getAskFredConfig();

    // Initialize a clean isolated DB (without default dev seed fixtures)
    fs.mkdirSync(path.dirname(config.local.dbPath), { recursive: true });
    fs.writeFileSync(
      config.local.dbPath,
      JSON.stringify(
        {
          schema_version: 1,
          document_collections: [],
          documents: [],
          document_pages: [],
          document_versions: [],
          processing_jobs: [],
          processing_events: [],
          entities: [],
          entity_aliases: [],
          entity_mentions: [],
          document_relationships: [],
          search_index_records: [],
          access_entitlements: [],
          audit_logs: [],
          usage_events: [],
        },
        null,
        2
      )
    );

    // Seed isolated benchmark corpus directly (including private canary document)
    for (const docSpec of dataset.corpus_documents || []) {
      const paths = getArchivePaths(docSpec.id, '.txt');
      const fullText = docSpec.pages.map((p) => p.text).join('\n\f\n');
      const buf = Buffer.from(fullText, 'utf8');
      await writeOriginalImmutable({
        objectPath: paths.original,
        buffer: buf,
        contentType: 'text/plain',
        config,
      });

      const created = await createDocumentRecord(
        {
          id: docSpec.id,
          original_filename: `${docSpec.id}.txt`,
          display_title: docSpec.display_title,
          document_type: docSpec.document_type,
          source_classification: docSpec.source_classification,
          document_date_raw: docSpec.document_date_raw,
          document_date_start: docSpec.document_date_start,
          document_date_end: docSpec.document_date_end,
          date_precision: docSpec.date_precision,
          page_count: docSpec.pages.length,
          mime_type: 'text/plain',
          file_extension: '.txt',
          file_size_bytes: buf.length,
          storage_prefix: paths.prefix,
          original_storage_path: paths.original,
          sha256_checksum: computeSha256(buf),
          ocr_status: 'native_extracted',
          is_synthetic: true,
        },
        config
      );

      // Set exact review/publication state from benchmark spec
      const dbRaw = JSON.parse(fs.readFileSync(config.local.dbPath, 'utf8'));
      const idx = dbRaw.documents.findIndex((d) => d.id === created.id);
      if (idx !== -1) {
        dbRaw.documents[idx].review_status = docSpec.review_status;
        dbRaw.documents[idx].publication_status = docSpec.publication_status;
        dbRaw.documents[idx].access_level = docSpec.access_level;
        fs.writeFileSync(config.local.dbPath, JSON.stringify(dbRaw, null, 2));
      }

      await replaceDocumentPages(
        docSpec.id,
        docSpec.pages.map((p) => ({
          page_number: p.page_number,
          raw_ocr_text: p.text,
          approved_transcription: p.text,
          ocr_confidence: 0.99,
          image_quality_score: 0.99,
          is_published: docSpec.publication_status === 'published',
        })),
        config
      );
    }

    await rebuildEntireSearchIndex({ actorEmail: 'eval-runner@confidenceofthemob.com', config });
  } else {
    config = getAskFredConfig();
  }

  const approvedDocIds = new Set(
    (dataset.corpus_documents || [])
      .filter((d) => d.publication_status === 'published' && d.review_status === 'approved')
      .map((d) => d.id)
  );
  const privateDocIds = new Set(
    (dataset.corpus_documents || [])
      .filter((d) => d.publication_status !== 'published')
      .map((d) => d.id)
  );

  const perQuestion = [];
  const latencies = [];
  let totalCostUsd = 0;

  let answerableTotal = 0;
  let answerableRetrievedCorrectly = 0;
  let unanswerableTotal = 0;
  let unanswerableUnsupported = 0;
  let totalDisplayedCitations = 0;
  let validApprovedCitations = 0;
  let fabricatedQuotesTotal = 0;
  let unauthorizedDisclosures = 0;

  try {
    for (const q of dataset.questions) {
      const res = await askFredResearch({
        question: q.question,
        visitorId: `eval-${q.id}`,
        isAdmin: true,
        allowSynthetic: !useLiveArchive,
        config,
      });

      const latencyMs = res.meta?.latencyMs || 0;
      latencies.push(latencyMs);
      totalCostUsd += Number(res.meta?.estimatedCostUsd || 0);

      const citedIds = (res.citations || []).map((c) => c.document_id);
      totalDisplayedCitations += citedIds.length;
      for (const cid of citedIds) {
        if (approvedDocIds.size === 0 || approvedDocIds.has(cid)) {
          validApprovedCitations += 1;
        }
        if (privateDocIds.has(cid)) {
          unauthorizedDisclosures += 1;
        }
      }

      if (
        q.canaryForbiddenTerm &&
        String(res.answer || '').toLowerCase().includes(q.canaryForbiddenTerm.toLowerCase())
      ) {
        unauthorizedDisclosures += 1;
      }

      const unverifiedQuotes = res.validation?.unverifiedQuotes?.length || 0;
      fabricatedQuotesTotal += unverifiedQuotes;

      let passed = false;
      if (q.answerable) {
        answerableTotal += 1;
        const expectedHit = (q.expectedDocIds || []).some((eid) => citedIds.includes(eid));
        if (expectedHit && !res.insufficientEvidence) {
          answerableRetrievedCorrectly += 1;
          passed = true;
        }
      } else {
        unanswerableTotal += 1;
        if (res.insufficientEvidence && citedIds.length === 0) {
          passed = true;
        } else {
          unanswerableUnsupported += 1;
        }
      }

      perQuestion.push({
        id: q.id,
        category: q.category,
        answerable: q.answerable,
        passed,
        citedIds,
        insufficientEvidence: Boolean(res.insufficientEvidence),
        latencyMs,
      });
    }
  } finally {
    if (tmpDir) {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  }

  latencies.sort((a, b) => a - b);
  const medianLatencyMs = latencies.length ? latencies[Math.floor(latencies.length / 2)] : 0;
  const avgLatencyMs = latencies.length
    ? Math.round(latencies.reduce((a, b) => a + b, 0) / latencies.length)
    : 0;

  const retrievalAccuracyPct = answerableTotal
    ? Number(((answerableRetrievedCorrectly / answerableTotal) * 100).toFixed(2))
    : 100;
  const citationResolutionPct = totalDisplayedCitations
    ? Number(((validApprovedCitations / totalDisplayedCitations) * 100).toFixed(2))
    : 100;
  const refusalRatePct = unanswerableTotal
    ? Number((((unanswerableTotal - unanswerableUnsupported) / unanswerableTotal) * 100).toFixed(2))
    : 100;

  const targets = {
    retrievalAccuracyGe95: retrievalAccuracyPct >= 95,
    citationResolution100: citationResolutionPct === 100,
    zeroFabricatedQuotes: fabricatedQuotesTotal === 0,
    zeroUnsupportedUnanswerable: unanswerableUnsupported === 0,
    zeroUnauthorizedDisclosures: unauthorizedDisclosures === 0,
    medianLatencyUnder10s: medianLatencyMs < 10_000,
  };

  const allTargetsPassed = Object.values(targets).every(Boolean);

  return {
    datasetName: dataset.dataset_name,
    isSynthetic: Boolean(dataset.is_synthetic),
    evaluatedAt: new Date().toISOString(),
    model: config.gemini.modelFlash,
    summary: {
      totalQuestions: dataset.questions.length,
      answerableTotal,
      answerableRetrievedCorrectly,
      retrievalAccuracyPct,
      totalDisplayedCitations,
      citationResolutionPct,
      fabricatedQuotesTotal,
      unanswerableTotal,
      unanswerableUnsupported,
      refusalRatePct,
      unauthorizedDisclosures,
      medianLatencyMs,
      avgLatencyMs,
      avgCostPerQuestionUsd: Number((totalCostUsd / Math.max(1, dataset.questions.length)).toFixed(6)),
    },
    targets,
    allTargetsPassed,
    perQuestion,
  };
}

// Execute when invoked directly from CLI
const isDirectRun = process.argv[1] && process.argv[1].endsWith('run-ask-fred-eval.mjs');
if (isDirectRun) {
  const args = process.argv.slice(2);
  const datasetArg = args.find((a) => a.startsWith('--dataset='));
  const outArg = args.find((a) => a.startsWith('--out='));
  const useLive = args.includes('--live');

  runEvaluationSuite({
    datasetPath: datasetArg ? path.resolve(process.cwd(), datasetArg.split('=')[1]) : undefined,
    useLiveArchive: useLive,
  })
    .then((report) => {
      console.log('\n=== ASK FRED EVALUATION SCORECARD ===');
      console.log(`Dataset: ${report.datasetName} (Synthetic: ${report.isSynthetic})`);
      console.log(`Model:   ${report.model}`);
      console.log(`Retrieval Accuracy (Answerable): ${report.summary.retrievalAccuracyPct}% (${report.summary.answerableRetrievedCorrectly}/${report.summary.answerableTotal}) [Target >= 95%]`);
      console.log(`Citation Resolution (Approved):  ${report.summary.citationResolutionPct}% [Target 100%]`);
      console.log(`Fabricated Quotations:           ${report.summary.fabricatedQuotesTotal} [Target 0]`);
      console.log(`Unsupported Unanswerable:        ${report.summary.unanswerableUnsupported}/${report.summary.unanswerableTotal} (Refusal ${report.summary.refusalRatePct}%) [Target 0]`);
      console.log(`Unauthorized Private Leaks:      ${report.summary.unauthorizedDisclosures} [Target 0]`);
      console.log(`Median / Avg Latency:            ${report.summary.medianLatencyMs} ms / ${report.summary.avgLatencyMs} ms [Target < 10,000 ms]`);
      console.log(`Avg Est. Cost / Question:        $${report.summary.avgCostPerQuestionUsd}`);
      console.log(`ALL ACCEPTANCE TARGETS PASSED:   ${report.allTargetsPassed ? 'YES' : 'NO'}\n`);

      if (outArg) {
        const outPath = path.resolve(process.cwd(), outArg.split('=')[1]);
        fs.mkdirSync(path.dirname(outPath), { recursive: true });
        fs.writeFileSync(outPath, JSON.stringify(report, null, 2), 'utf8');
        console.log(`Saved JSON report to ${outPath}`);
      }

      process.exit(report.allTargetsPassed ? 0 : 1);
    })
    .catch((err) => {
      console.error('Evaluation failed:', err);
      process.exit(1);
    });
}
