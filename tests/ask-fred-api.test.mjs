import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import test from 'node:test';

import authHandler from '../pages/api/admin/archive/auth.js';
import overviewHandler from '../pages/api/admin/archive/overview.js';
import docsHandler from '../pages/api/admin/archive/documents/index.js';
import docDetailHandler from '../pages/api/admin/archive/documents/[id].js';
import uploadInitHandler from '../pages/api/admin/archive/uploads/init.js';
import localUploadHandler from '../pages/api/admin/archive/local-upload.js';
import uploadCompleteHandler from '../pages/api/admin/archive/uploads/complete.js';
import exportHandler from '../pages/api/admin/archive/export.js';

function createMockRes() {
  const headers = {};
  let statusCode = 200;
  let body = null;
  return {
    setHeader(k, v) {
      headers[k.toLowerCase()] = v;
    },
    getHeader(k) {
      return headers[k.toLowerCase()];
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

test('Admin Archive API enforces 401 auth, runs direct upload + pipeline, review/redact, and ZIP export', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ask-fred-api-'));
  process.env.ASK_FRED_PROVIDER_MODE = 'mock';
  process.env.ASK_FRED_LOCAL_DATA_DIR = tmpDir;
  process.env.ASK_FRED_SESSION_SECRET = 'api-test-secret-0123456789abcdef0123456789abcdef';
  process.env.ASK_FRED_ADMIN_EMAIL = 'admin@confidenceofthemob.com';
  process.env.ASK_FRED_ADMIN_EMAILS = 'admin@confidenceofthemob.com';
  process.env.ASK_FRED_ADMIN_PASSWORD = 'api-test-password';

  try {
    // 1. Unauthenticated request must return 401
    const unauthRes = createMockRes();
    await overviewHandler({ method: 'GET', headers: {} }, unauthRes);
    assert.equal(unauthRes.statusCode, 401);

    // 2. Login via POST /api/admin/archive/auth
    const loginRes = createMockRes();
    await authHandler(
      {
        method: 'POST',
        headers: {},
        body: { email: 'admin@confidenceofthemob.com', password: 'api-test-password' },
      },
      loginRes
    );
    assert.equal(loginRes.statusCode, 200);
    assert.equal(loginRes.body.authenticated, true);
    const setCookie = loginRes.headers['set-cookie'];
    assert.ok(setCookie && setCookie.includes('HttpOnly'));
    const cookieHeader = setCookie.split(';')[0];

    // 3. Overview works with session cookie and includes noindex + no-store headers
    const ovRes = createMockRes();
    await overviewHandler({ method: 'GET', headers: { cookie: cookieHeader } }, ovRes);
    assert.equal(ovRes.statusCode, 200);
    assert.equal(ovRes.headers['x-robots-tag'], 'noindex, nofollow');
    assert.equal(ovRes.headers['cache-control'], 'no-store, private');
    assert.ok(ovRes.body.metrics.totalDocuments >= 3);

    // 4. Direct upload flow: init -> PUT signed local upload -> complete
    const sampleContent = Buffer.from(
      '[SYNTHETIC] IRS Boston Memo — April 13, 1961\nAgent Fred G. Pastore logged witness phone 555-018-9921.\n',
      'utf8'
    );

    const initRes = createMockRes();
    await uploadInitHandler(
      {
        method: 'POST',
        headers: { cookie: cookieHeader },
        body: {
          filename: 'SYNTHETIC_api_memo_1961-04-13.txt',
          fileSizeBytes: sampleContent.length,
          mimeType: 'text/plain',
        },
      },
      initRes
    );
    assert.equal(initRes.statusCode, 201);
    const docId = initRes.body.document.id;
    const uploadUrl = new URL(initRes.body.upload.url, 'http://localhost:3000');
    const token = uploadUrl.searchParams.get('token');
    assert.ok(token);

    // Stream raw bytes to local-upload handler
    const streamReq = Readable.from([sampleContent]);
    streamReq.method = 'PUT';
    streamReq.headers = { cookie: cookieHeader };
    streamReq.query = { token };
    const putRes = createMockRes();
    await localUploadHandler(streamReq, putRes);
    assert.equal(putRes.statusCode, 200);
    assert.equal(putRes.body.ok, true);

    // Trigger completion & processing pipeline
    const completeRes = createMockRes();
    await uploadCompleteHandler(
      {
        method: 'POST',
        headers: { cookie: cookieHeader },
        body: { documentId: docId },
      },
      completeRes
    );
    assert.equal(completeRes.statusCode, 200);
    assert.equal(completeRes.body.ok, true);
    assert.equal(completeRes.body.document.publication_status, 'private');
    assert.equal(completeRes.body.document.ocr_status, 'native_extracted');
    assert.ok(completeRes.body.document.sensitivity_flags.length >= 1);

    // 5. Review detail & publish with redaction
    const detailRes = createMockRes();
    await docDetailHandler(
      { method: 'GET', headers: { cookie: cookieHeader }, query: { id: docId } },
      detailRes
    );
    assert.equal(detailRes.statusCode, 200);
    assert.equal(detailRes.body.pages.length, 1);
    assert.ok(detailRes.body.pages[0].signed_image_url);

    const patchRes = createMockRes();
    await docDetailHandler(
      {
        method: 'PATCH',
        headers: { cookie: cookieHeader },
        query: { id: docId },
        body: {
          action: 'approve_publish',
          metadataPatch: { display_title: '[SYNTHETIC] Redacted 1961 Memo' },
          pageUpdates: [
            {
              id: detailRes.body.pages[0].id,
              page_number: 1,
              approved_transcription: detailRes.body.pages[0].approved_transcription,
              is_published: true,
            },
          ],
          redactionRules: [{ term: '555-018-9921', reason: 'Witness phone' }],
        },
      },
      patchRes
    );
    assert.equal(patchRes.statusCode, 200);
    assert.equal(patchRes.body.document.publication_status, 'published');
    assert.doesNotMatch(patchRes.body.pages[0].approved_transcription, /555-018-9921/);

    // 6. List documents filter check
    const listRes = createMockRes();
    await docsHandler(
      { method: 'GET', headers: { cookie: cookieHeader }, query: { publicationStatus: 'published' } },
      listRes
    );
    assert.equal(listRes.statusCode, 200);
    assert.ok(listRes.body.documents.some((d) => d.id === docId));

    // 7. Export ZIP check
    const expRes = createMockRes();
    await exportHandler({ method: 'GET', headers: { cookie: cookieHeader } }, expRes);
    assert.equal(expRes.statusCode, 200);
    assert.equal(expRes.headers['content-type'], 'application/zip');
    assert.ok(Buffer.isBuffer(expRes.body) && expRes.body[0] === 0x50 && expRes.body[1] === 0x4b);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
