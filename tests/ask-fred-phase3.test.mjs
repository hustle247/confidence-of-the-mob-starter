import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { createAdminSessionToken } from '../lib/ask-fred/auth.js';
import { AMAZON_BOOK_URL, detectBookReference } from '../lib/ask-fred/book-knowledge.js';
import { getAskFredConfig } from '../lib/ask-fred/config.js';
import { getDashboardOverview } from '../lib/ask-fred/db.js';
import { rebuildEntireSearchIndex } from '../lib/ask-fred/file-search.js';
import { signLocalStorageToken } from '../lib/ask-fred/storage.js';
import askFredHandler from '../pages/api/ask-fred.js';
import readerConversationsHandler from '../pages/api/ask-fred/conversations.js';
import publicPresetsHandler from '../pages/api/ask-fred/presets.js';
import readerAuthHandler from '../pages/api/ask-fred/auth.js';
import adminConversationsHandler from '../pages/api/admin/archive/conversations.js';
import adminPresetsHandler from '../pages/api/admin/archive/presets.js';
import { saveDocumentReview } from '../lib/ask-fred/pipeline.js';
import searchHandler from '../pages/api/archive/search.js';
import docViewerHandler from '../pages/api/archive/document/[id].js';
import publicFileHandler from '../pages/api/archive/file.js';
import feedbackHandler from '../pages/api/archive/feedback.js';

function createMockRes() {
  const headers = {};
  let statusCode = 200;
  let body = null;
  return {
    setHeader(k, v) {
      headers[k.toLowerCase()] = v;
    },
    status(code) {
      statusCode = code;
      return this;
    },
    json(data) {
      body = data;
      return this;
    },
    send(data) {
      body = data;
      return this;
    },
    get statusCode() {
      return statusCode;
    },
    get body() {
      return body;
    },
    get headers() {
      return headers;
    },
  };
}

const APPROVED_DOC_ID = '22222222-2222-4222-8222-222222222201';
const PRIVATE_DOC_ID = '22222222-2222-4222-8222-222222222202';

test('Phase 3 Public APIs enforce preview flag, block private docs/paths, and serve verified Mode A, Mode B, Viewer & Feedback', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ask-fred-p3-'));
  process.env.ASK_FRED_PROVIDER_MODE = 'mock';
  process.env.ASK_FRED_LOCAL_DATA_DIR = tmpDir;
  process.env.ASK_FRED_SESSION_SECRET = 'phase3-test-secret-0123456789abcdef0123456789abcdef';
  process.env.ASK_FRED_DAILY_SPEND_CAP_USD = '5.00';
  process.env.ASK_FRED_PUBLIC_PREVIEW_ENABLED = 'false';

  try {
    const config = getAskFredConfig();
    await getDashboardOverview(config);
    await rebuildEntireSearchIndex({ actorEmail: 'admin@confidenceofthemob.com', config });

    // 1. When public preview flag is false and caller is not admin -> 403 locked
    const lockedAsk = createMockRes();
    await askFredHandler(
      { method: 'POST', headers: {}, body: { question: 'Maverick Square?' } },
      lockedAsk
    );
    assert.equal(lockedAsk.statusCode, 403);

    const lockedSearch = createMockRes();
    await searchHandler({ method: 'GET', headers: {}, query: { q: 'Maverick' } }, lockedSearch);
    assert.equal(lockedSearch.statusCode, 403);

    const lockedDoc = createMockRes();
    await docViewerHandler(
      { method: 'GET', headers: {}, query: { id: APPROVED_DOC_ID } },
      lockedDoc
    );
    assert.equal(lockedDoc.statusCode, 403);

    // 2. Enable public preview flag -> unauthenticated guest gets 401 authRequired on Mode A
    process.env.ASK_FRED_PUBLIC_PREVIEW_ENABLED = 'true';

    const guestAskRes = createMockRes();
    await askFredHandler(
      {
        method: 'POST',
        headers: { 'x-forwarded-for': '203.0.113.10', 'user-agent': 'TestBrowser/1.0' },
        body: { question: 'What do the records say about Maverick Square in East Boston?' },
      },
      guestAskRes
    );
    assert.equal(guestAskRes.statusCode, 401);
    assert.equal(guestAskRes.body.authRequired, true);

    // 3. Guest signs up for a free reader account (name, email, password, reason)
    const signupRes = createMockRes();
    await readerAuthHandler(
      {
        method: 'POST',
        headers: {},
        body: {
          action: 'signup',
          name: 'Maria Rossi',
          email: 'maria@example.com',
          password: 'securepassword123',
          reason: 'knew_fred',
        },
      },
      signupRes
    );
    assert.equal(signupRes.statusCode, 200);
    assert.equal(signupRes.body.authenticated, true);
    const readerCookie = String(signupRes.headers['set-cookie'] || '').split(';')[0];
    assert.ok(readerCookie.startsWith('ask_fred_reader_session='));

    const askRes = createMockRes();
    await askFredHandler(
      {
        method: 'POST',
        headers: {
          cookie: readerCookie,
          'x-forwarded-for': '203.0.113.10',
          'user-agent': 'TestBrowser/1.0',
        },
        body: { question: 'What do the records say about Maverick Square in East Boston?' },
      },
      askRes
    );
    assert.equal(askRes.statusCode, 200);
    assert.equal(askRes.body.insufficientEvidence, false);
    assert.ok(askRes.body.citations.length >= 1);
    assert.equal(askRes.body.citations[0].document_id, APPROVED_DOC_ID);
    assert.ok(Array.isArray(askRes.body.suggestedFollowUps));

    // Mode B Search the Box
    const searchRes = createMockRes();
    await searchHandler(
      { method: 'GET', headers: {}, query: { q: '"Maverick Square"', fuzzy: 'false' } },
      searchRes
    );
    assert.equal(searchRes.statusCode, 200);
    assert.equal(searchRes.body.exactCount, 1);
    assert.equal(searchRes.body.results[0].document_id, APPROVED_DOC_ID);

    // Document Viewer API: returns approved doc, strips raw_ocr_text, returns 404 for private doc
    const docRes = createMockRes();
    await docViewerHandler(
      { method: 'GET', headers: {}, query: { id: APPROVED_DOC_ID } },
      docRes
    );
    assert.equal(docRes.statusCode, 200);
    assert.equal(docRes.body.document.id, APPROVED_DOC_ID);
    assert.equal(docRes.body.pages.length, 2);
    assert.equal(docRes.body.pages[0].raw_ocr_text, undefined);
    assert.ok(docRes.body.pages[0].approved_transcription);

    const privateDocRes = createMockRes();
    await docViewerHandler(
      { method: 'GET', headers: {}, query: { id: PRIVATE_DOC_ID } },
      privateDocRes
    );
    assert.equal(privateDocRes.statusCode, 404);

    // Public file streamer strictly blocks original/ and ocr/ paths even if token crafted
    const forbiddenToken = signLocalStorageToken(
      {
        action: 'public_read',
        visibility: 'public',
        objectPath: `archive/${APPROVED_DOC_ID}/original/original.txt`,
      },
      300,
      getAskFredConfig()
    );
    const forbiddenFileRes = createMockRes();
    await publicFileHandler(
      { method: 'GET', headers: {}, query: { token: forbiddenToken } },
      forbiddenFileRes
    );
    assert.equal(forbiddenFileRes.statusCode, 403);

    // Feedback API validates rating and saves feedback linked to persisted messageId
    assert.ok(askRes.body.conversationId, 'Expected persisted conversationId');
    assert.ok(askRes.body.messageId, 'Expected persisted messageId');
    const fbRes = createMockRes();
    await feedbackHandler(
      {
        method: 'POST',
        headers: {},
        body: {
          messageId: askRes.body.messageId,
          rating: 'helpful',
          question: 'What happened at Maverick Square?',
        },
      },
      fbRes
    );
    assert.equal(fbRes.statusCode, 201);
    assert.equal(fbRes.body.ok, true);

    // Admin Conversations Log API enforces 401 without session, and returns saved prompt/output/citations/feedback when authenticated
    const unauthLogsRes = createMockRes();
    await adminConversationsHandler({ method: 'GET', headers: {}, query: {} }, unauthLogsRes);
    assert.equal(unauthLogsRes.statusCode, 401);

    // Also run a zero-result Mode B search so we verify zero-result searches are logged
    const zeroSearchRes = createMockRes();
    await searchHandler(
      { method: 'GET', headers: { cookie: readerCookie }, query: { q: 'zzznonexistentterm999', fuzzy: 'false' } },
      zeroSearchRes
    );
    assert.equal(zeroSearchRes.statusCode, 200);
    assert.equal(zeroSearchRes.body.totalCount, 0);

    const cfg = getAskFredConfig();
    const adminToken = createAdminSessionToken(
      { email: 'admin@confidenceofthemob.com', role: 'admin' },
      cfg
    );
    const logsRes = createMockRes();
    await adminConversationsHandler(
      {
        method: 'GET',
        headers: { cookie: `${cfg.auth.sessionCookieName}=${adminToken}` },
        query: { limit: '20', mode: 'ask_fred' },
      },
      logsRes
    );
    assert.equal(logsRes.statusCode, 200);
    assert.equal(logsRes.body.summary.totalQuestions, 1);
    assert.equal(logsRes.body.summary.totalSearches, 2);
    assert.equal(logsRes.body.summary.zeroResultSearches, 1);
    assert.equal(logsRes.body.summary.helpfulCount, 1);
    assert.equal(logsRes.body.logs[0].entry_type, 'mode_a_ask_fred');
    assert.equal(logsRes.body.logs[0].question, 'What do the records say about Maverick Square in East Boston?');
    assert.equal(logsRes.body.logs[0].user_email, 'maria@example.com');
    assert.equal(logsRes.body.logs[0].user_name, 'Maria Rossi');
    assert.equal(logsRes.body.logs[0].interest_reason, 'knew_fred');
    assert.ok(logsRes.body.logs[0].answer.length > 10);
    assert.ok(logsRes.body.logs[0].citations.length >= 1);
    assert.equal(logsRes.body.logs[0].feedback.length, 1);

    // Mode B filter returns logged searches including zero-result searches
    const modeBLogsRes = createMockRes();
    await adminConversationsHandler(
      {
        method: 'GET',
        headers: { cookie: `${cfg.auth.sessionCookieName}=${adminToken}` },
        query: { limit: '20', mode: 'search_box' },
      },
      modeBLogsRes
    );
    assert.equal(modeBLogsRes.statusCode, 200);
    assert.equal(modeBLogsRes.body.logs.length, 2);
    const zeroEntry = modeBLogsRes.body.logs.find((l) => l.question === 'zzznonexistentterm999');
    assert.ok(zeroEntry, 'Expected zero-result Mode B search to be logged');
    assert.equal(zeroEntry.entry_type, 'mode_b_search');
    assert.equal(zeroEntry.result_count, 0);
    assert.equal(zeroEntry.insufficient_evidence, true);
    assert.equal(zeroEntry.user_email, 'maria@example.com');

    // CSV export returns text/csv with both Mode A and Mode B entries
    const csvRes = createMockRes();
    await adminConversationsHandler(
      {
        method: 'GET',
        headers: { cookie: `${cfg.auth.sessionCookieName}=${adminToken}` },
        query: { format: 'csv', mode: 'all' },
      },
      csvRes
    );
    assert.equal(csvRes.statusCode, 200);
    assert.match(String(csvRes.headers['content-type'] || ''), /text\/csv/i);
    assert.match(String(csvRes.body), /Timestamp,Mode,Source,Status/);
    assert.match(String(csvRes.body), /Mode A · Ask Fred/);
    assert.match(String(csvRes.body), /Mode B · Search the Box/);
    assert.match(String(csvRes.body), /zzznonexistentterm999/);

    // 4. Sign-in link (magic_link) & Forgot Password (reset_password) return identical generic "Check your email" message
    const magicExisting = createMockRes();
    await readerAuthHandler(
      {
        method: 'POST',
        headers: { host: 'www.confidenceofthemob.com', 'x-forwarded-proto': 'https' },
        body: { action: 'magic_link', email: 'maria@example.com' },
      },
      magicExisting
    );
    const magicUnknown = createMockRes();
    await readerAuthHandler(
      {
        method: 'POST',
        headers: { host: 'www.confidenceofthemob.com', 'x-forwarded-proto': 'https' },
        body: { action: 'magic_link', email: 'does-not-exist@example.com' },
      },
      magicUnknown
    );
    assert.equal(magicExisting.statusCode, 200);
    assert.equal(magicUnknown.statusCode, 200);
    assert.equal(magicExisting.body.message, magicUnknown.body.message);
    assert.match(magicExisting.body.message, /check your email/i);

    const resetRes = createMockRes();
    await readerAuthHandler(
      {
        method: 'POST',
        headers: { host: 'www.confidenceofthemob.com', 'x-forwarded-proto': 'https' },
        body: { action: 'reset_password', email: 'does-not-exist@example.com' },
      },
      resetRes
    );
    assert.equal(resetRes.statusCode, 200);
    assert.equal(resetRes.body.resetEmailSent, true);
    assert.equal(resetRes.body.message, magicExisting.body.message);

    // 5. Expired link returns 401 with expiredLink: true
    const expiredRes = createMockRes();
    await readerAuthHandler(
      {
        method: 'POST',
        headers: {},
        body: { action: 'magic_exchange', accessToken: 'expired-token-123' },
      },
      expiredRes
    );
    assert.equal(expiredRes.statusCode, 401);
    assert.equal(expiredRes.body.expiredLink, true);

    // 6. Password recovery update_password signs user in as free_user (never admin)
    const updatePwRes = createMockRes();
    await readerAuthHandler(
      {
        method: 'POST',
        headers: {},
        body: {
          action: 'update_password',
          accessToken: 'valid-recovery-token-123',
          newPassword: 'newSecurePassword123',
        },
      },
      updatePwRes
    );
    assert.equal(updatePwRes.statusCode, 200);
    assert.equal(updatePwRes.body.authenticated, true);
    assert.equal(updatePwRes.body.user.tier, 'free_user');
    assert.notEqual(updatePwRes.body.user.isAdmin, true);

    // 7. Preset Questions: hidden until approved, instant $0 match ignoring case/punctuation,
    //    does NOT consume daily quota, logged as "Preset", and hidden immediately when cited doc unpublished
    const emptyPresetsRes = createMockRes();
    await publicPresetsHandler({ method: 'GET', headers: {} }, emptyPresetsRes);
    assert.equal(emptyPresetsRes.statusCode, 200);
    assert.equal(emptyPresetsRes.body.presets.length, 0, 'Unapproved presets must stay hidden');

    const adminCookieHeader = `${cfg.auth.sessionCookieName}=${adminToken}`;
    const adminListPresetsRes = createMockRes();
    await adminPresetsHandler(
      { method: 'GET', headers: { cookie: adminCookieHeader } },
      adminListPresetsRes
    );
    assert.equal(adminListPresetsRes.statusCode, 200);
    assert.equal(adminListPresetsRes.body.presets.length, 6);

    const maverickPreset = adminListPresetsRes.body.presets.find((p) =>
      p.question.includes('Maverick Square')
    );
    assert.ok(maverickPreset);

    // Generate draft, then approve it
    const genDraftRes = createMockRes();
    await adminPresetsHandler(
      {
        method: 'POST',
        headers: { cookie: adminCookieHeader },
        body: { action: 'generate_draft', id: maverickPreset.id },
      },
      genDraftRes
    );
    assert.equal(genDraftRes.statusCode, 200);
    assert.equal(genDraftRes.body.preset.status, 'draft');
    assert.ok(genDraftRes.body.preset.citations.length >= 1);

    const approvePresetRes = createMockRes();
    await adminPresetsHandler(
      {
        method: 'PATCH',
        headers: { cookie: adminCookieHeader },
        body: { id: maverickPreset.id, status: 'approved' },
      },
      approvePresetRes
    );
    assert.equal(approvePresetRes.statusCode, 200);
    assert.equal(approvePresetRes.body.preset.status, 'approved');

    // Public presets now exposes ONLY the 1 approved preset
    const pubPresetsRes = createMockRes();
    await publicPresetsHandler({ method: 'GET', headers: {} }, pubPresetsRes);
    assert.equal(pubPresetsRes.body.presets.length, 1);

    // Reader asks the same question with different case & punctuation -> instant preset hit, $0 cost, quota unchanged
    const quotaBefore = askRes.body.quota?.usedToday ?? 1;
    const presetAskRes = createMockRes();
    await askFredHandler(
      {
        method: 'POST',
        headers: { cookie: readerCookie },
        body: { question: '  which documents mention maverick square?! ' },
      },
      presetAskRes
    );
    assert.equal(presetAskRes.statusCode, 200);
    assert.equal(presetAskRes.body.isPreset, true);
    assert.equal(presetAskRes.body.quota.usedToday, quotaBefore, 'Preset must not consume daily quota');
    assert.ok(presetAskRes.body.conversationId);
    assert.ok(presetAskRes.body.messageId);

    // Logged in Questions & Logs as "Preset" with $0 cost
    const presetLogsRes = createMockRes();
    await adminConversationsHandler(
      {
        method: 'GET',
        headers: { cookie: adminCookieHeader },
        query: { mode: 'preset' },
      },
      presetLogsRes
    );
    assert.equal(presetLogsRes.statusCode, 200);
    assert.equal(presetLogsRes.body.logs.length, 1);
    assert.equal(presetLogsRes.body.logs[0].entry_type, 'preset');
    assert.equal(presetLogsRes.body.logs[0].estimated_cost_usd, 0);

    // Unpublishing the cited document marks the preset needs_refresh & hides it from readers immediately
    await saveDocumentReview({
      documentId: APPROVED_DOC_ID,
      actorEmail: 'admin@confidenceofthemob.com',
      action: 'unpublish',
      config: getAskFredConfig(),
    });
    const afterUnpubPresetsRes = createMockRes();
    await publicPresetsHandler({ method: 'GET', headers: {} }, afterUnpubPresetsRes);
    assert.equal(afterUnpubPresetsRes.body.presets.length, 0, 'Preset citing unpublished doc must hide immediately');

    // 8. Reader's own saved conversations API: 401 when unauthenticated, returns Maria's sessions with citations, and supports archiving own session
    const unauthConvRes = createMockRes();
    await readerConversationsHandler({ method: 'GET', headers: {}, query: {} }, unauthConvRes);
    assert.equal(unauthConvRes.statusCode, 401);

    const mariaConvRes = createMockRes();
    await readerConversationsHandler(
      { method: 'GET', headers: { cookie: readerCookie }, query: {} },
      mariaConvRes
    );
    assert.equal(mariaConvRes.statusCode, 200);
    assert.ok(mariaConvRes.body.conversations.length >= 1);
    assert.ok(mariaConvRes.body.conversations[0].messages.length >= 2);

    const firstConvId = mariaConvRes.body.conversations[0].id;
    const delConvRes = createMockRes();
    await readerConversationsHandler(
      { method: 'DELETE', headers: { cookie: readerCookie }, query: { id: firstConvId } },
      delConvRes
    );
    assert.equal(delConvRes.statusCode, 200);
    assert.equal(delConvRes.body.ok, true);

    // 9. Private Book Knowledge: detects book mentions & returns Amazon CTA without leaking book text
    const privateBookCorpus = [
      {
        document: {
          id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
          display_title: 'Confidence of the Mob (Full Book)',
          source_classification: 'book_narrative',
          publication_status: 'private',
          review_status: 'approved',
        },
        pages: [
          {
            page_number: 42,
            approved_transcription:
              'Chapter 4 details how Bernard Goldfine and Sherman Adams triggered Boston Special Project Four inside the IRS.',
          },
        ],
      },
    ];
    const bookHit = detectBookReference(
      'What happened with Bernard Goldfine and Special Project Four?',
      privateBookCorpus
    );
    assert.ok(bookHit && bookHit.mentioned === true);
    assert.equal(bookHit.amazonUrl, AMAZON_BOOK_URL);
    assert.equal(bookHit.excerpt, undefined, 'Must never leak book text or excerpts');

    const bookMiss = detectBookReference(
      'What was the weather in Tokyo in 1995?',
      privateBookCorpus
    );
    assert.equal(bookMiss, null);
  } finally {
    process.env.ASK_FRED_PUBLIC_PREVIEW_ENABLED = 'false';
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
