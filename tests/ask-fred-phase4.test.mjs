import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { getAskFredConfig } from '../lib/ask-fred/config.js';
import { getDashboardOverview } from '../lib/ask-fred/db.js';
import { askFredResearch } from '../lib/ask-fred/retrieval.js';
import { readObject } from '../lib/ask-fred/storage.js';
import { runEvaluationSuite } from '../scripts/run-ask-fred-eval.mjs';
import { verifyArchiveBackupRoundTrip } from '../scripts/verify-archive-backup.mjs';

test('Phase 4: 50-question synthetic benchmark passes all Section 18 acceptance targets', async () => {
  const report = await runEvaluationSuite();
  assert.equal(report.summary.totalQuestions, 50);
  assert.equal(report.summary.answerableTotal, 40);
  assert.equal(report.summary.unanswerableTotal, 10);
  assert.ok(
    report.summary.retrievalAccuracyPct >= 95,
    `Expected >= 95% retrieval accuracy, got ${report.summary.retrievalAccuracyPct}%`
  );
  assert.equal(report.summary.citationResolutionPct, 100);
  assert.equal(report.summary.fabricatedQuotesTotal, 0);
  assert.equal(report.summary.unanswerableUnsupported, 0);
  assert.equal(report.summary.unauthorizedDisclosures, 0);
  assert.ok(report.summary.medianLatencyMs < 10_000);
  assert.equal(report.allTargetsPassed, true);
});

test('Phase 4: Security hardening blocks storage path traversal and enforces visitor daily rate limits', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ask-fred-sec-'));
  process.env.ASK_FRED_PROVIDER_MODE = 'mock';
  process.env.ASK_FRED_LOCAL_DATA_DIR = tmpDir;
  process.env.ASK_FRED_DAILY_SPEND_CAP_USD = '5.00';
  process.env.ASK_FRED_ANON_QUESTIONS_PER_DAY = '2';

  try {
    const config = getAskFredConfig();
    await getDashboardOverview(config);

    // 1. Path traversal attempt in storage layer must throw
    await assert.rejects(
      () =>
        readObject({
          objectPath: '../../../etc/passwd',
          visibility: 'private',
          config,
        }),
      /Invalid storage path/
    );

    // 2. Per-visitor daily question limit enforces 429 on 3rd distinct question
    const q1 = await askFredResearch({
      question: 'Question one about Maverick Square',
      visitorId: 'rate-limit-visitor',
      allowSynthetic: true,
      config,
    });
    assert.equal(q1.ok, true);

    const q2 = await askFredResearch({
      question: 'Question two about Post Office Square',
      visitorId: 'rate-limit-visitor',
      allowSynthetic: true,
      config,
    });
    assert.equal(q2.ok, true);

    const q3 = await askFredResearch({
      question: 'Question three should hit daily visitor limit',
      visitorId: 'rate-limit-visitor',
      allowSynthetic: true,
      config,
    });
    assert.equal(q3.ok, false);
    assert.equal(q3.statusCode, 429);
    assert.equal(q3.reason, 'rate_limited');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Phase 4: Portable ZIP backup & recovery round-trip verifies manifest, DB snapshots, and original files', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ask-fred-bak-'));
  process.env.ASK_FRED_PROVIDER_MODE = 'mock';
  process.env.ASK_FRED_LOCAL_DATA_DIR = tmpDir;

  try {
    const config = getAskFredConfig();
    await getDashboardOverview(config);

    const check = await verifyArchiveBackupRoundTrip(config);
    assert.equal(check.ok, true);
    assert.equal(check.exportFormat, 'ask-fred-portable-archive-v1');
    assert.ok(check.documentsCount >= 3);
    assert.equal(check.verifiedOriginals, check.documentsCount);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
