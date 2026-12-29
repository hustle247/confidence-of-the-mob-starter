import os from 'os';
import path from 'path';

function parseBool(value, defaultValue = false) {
  if (value === undefined || value === null || value === '') return defaultValue;
  return String(value).toLowerCase() === 'true' || value === '1';
}

function parseNumber(value, defaultValue) {
  const n = Number(value);
  return Number.isFinite(n) ? n : defaultValue;
}

export function getAskFredConfig() {
  const isProd = process.env.NODE_ENV === 'production';

  const supabasePublishableKey =
    process.env.SUPABASE_PUBLISHABLE_KEY || process.env.SUPABASE_ANON_KEY || '';
  const supabaseSecretKey =
    process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY || '';

  const hasSupabase = Boolean(process.env.SUPABASE_URL && supabaseSecretKey);
  const hasGcs = Boolean(
    process.env.GCS_PRIVATE_BUCKET &&
    process.env.GCP_SERVICE_ACCOUNT_EMAIL &&
    process.env.GCP_SERVICE_ACCOUNT_PRIVATE_KEY
  );
  const hasDocumentAi = Boolean(
    process.env.GCP_PROJECT_ID &&
    process.env.GCP_DOCUMENT_AI_PROCESSOR_ID &&
    process.env.GCP_SERVICE_ACCOUNT_EMAIL &&
    process.env.GCP_SERVICE_ACCOUNT_PRIVATE_KEY
  );
  const hasGemini = Boolean(process.env.GEMINI_API_KEY);
  const geminiPaidTierConfirmed = parseBool(process.env.GEMINI_PAID_TIER_CONFIRMED, false);

  const requestedMode = (
    process.env.ASK_FRED_PROVIDER_MODE ||
    process.env.ASK_FRED_MODE ||
    ''
  )
    .trim()
    .toLowerCase();

  // Auto-enable live mode when Supabase is configured (or on Vercel) unless explicitly set to 'mock'
  const isVercel = Boolean(process.env.VERCEL);
  const providerMode =
    requestedMode === 'mock'
      ? 'mock'
      : requestedMode === 'live' || hasSupabase || isVercel
      ? 'live'
      : 'mock';

  // Never write to read-only /var/task on Vercel; use /tmp when local storage is ever needed there
  const localDataDir = process.env.ASK_FRED_LOCAL_DATA_DIR
    ? path.resolve(process.env.ASK_FRED_LOCAL_DATA_DIR)
    : isVercel
    ? path.join(os.tmpdir(), 'ask-fred-local')
    : path.join(process.cwd(), '.ask-fred-local');

  const adminEmails = (process.env.ASK_FRED_ADMIN_EMAILS || process.env.ASK_FRED_ADMIN_EMAIL || 'admin@confidenceofthemob.com')
    .split(',')
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);

  return {
    isProd,
    providerMode,
    features: {
      publicPreviewEnabled: parseBool(process.env.ASK_FRED_PUBLIC_PREVIEW_ENABLED, false),
      adminEnabled: parseBool(process.env.ASK_FRED_ADMIN_ENABLED, true),
      visionReviewEnabled: parseBool(process.env.ASK_FRED_VISION_REVIEW_ENABLED, true),
      requireReaderAccount: parseBool(process.env.ASK_FRED_REQUIRE_READER_ACCOUNT, true),
    },
    providers: {
      useSupabase: providerMode === 'live' && hasSupabase,
      useGcs: providerMode === 'live' && hasGcs,
      useDocumentAi: providerMode === 'live' && hasDocumentAi,
      useGemini: providerMode === 'live' && hasGemini && geminiPaidTierConfirmed,
      geminiPaidTierConfirmed,
      hasSupabase,
      hasGcs,
      hasDocumentAi,
      hasGemini,
    },
    local: {
      dataDir: localDataDir,
      dbPath: path.join(localDataDir, 'db.json'),
      privateStorageDir: path.join(localDataDir, 'private'),
      publicStorageDir: path.join(localDataDir, 'public'),
    },
    auth: {
      sessionSecret:
        process.env.ASK_FRED_SESSION_SECRET ||
        (!isProd ? 'ask-fred-dev-only-insecure-session-secret-change-in-prod' : ''),
      sessionCookieName: 'ask_fred_admin_session',
      readerSessionCookieName: 'ask_fred_reader_session',
      sessionTtlSeconds: 60 * 60 * 12, // 12 hours
      readerSessionTtlSeconds: 60 * 60 * 24 * 30, // 30 days
      adminEmails,
      fallbackAdminEmail: (process.env.ASK_FRED_ADMIN_EMAIL || 'admin@confidenceofthemob.com').trim().toLowerCase(),
      fallbackAdminPassword:
        process.env.ASK_FRED_ADMIN_PASSWORD || (!isProd ? 'dev-archive-local-only' : ''),
      supabaseAuthEnabled:
        providerMode === 'live' && Boolean(process.env.SUPABASE_URL && supabasePublishableKey),
    },
    supabase: {
      url: (process.env.SUPABASE_URL || '').replace(/\/$/, ''),
      publishableKey: supabasePublishableKey,
      secretKey: supabaseSecretKey,
      // Legacy aliases preserved for backward compatibility
      anonKey: supabasePublishableKey,
      serviceRoleKey: supabaseSecretKey,
    },
    gcp: {
      projectId: process.env.GCP_PROJECT_ID || '',
      serviceAccountEmail: process.env.GCP_SERVICE_ACCOUNT_EMAIL || '',
      serviceAccountPrivateKey: (process.env.GCP_SERVICE_ACCOUNT_PRIVATE_KEY || '').replace(/\\n/g, '\n'),
      privateBucket: process.env.GCS_PRIVATE_BUCKET || 'local-archive-private',
      publicBucket: process.env.GCS_PUBLIC_BUCKET || 'local-archive-public',
      signedUrlTtlSeconds: parseNumber(process.env.GCS_SIGNED_URL_TTL_SECONDS, 900),
      documentAiLocation: process.env.GCP_DOCUMENT_AI_LOCATION || 'us',
      documentAiProcessorId: process.env.GCP_DOCUMENT_AI_PROCESSOR_ID || '',
    },
    gemini: {
      apiKey: process.env.GEMINI_API_KEY || '',
      modelFlash: process.env.GEMINI_MODEL_FLASH || 'gemini-3.8-flash',
      modelFast: process.env.GEMINI_MODEL_FAST || 'gemini-3.5-flash-lite',
      modelPro: process.env.GEMINI_MODEL_PRO || 'gemini-3.1-pro-preview',
      thinkingLevel: (() => {
        const raw = (process.env.GEMINI_THINKING_LEVEL || 'low').trim().toLowerCase();
        // `minimal` is not an allowed option for gemini-3.8-flash
        return ['low', 'medium', 'high', 'default', 'off'].includes(raw) ? raw : 'low';
      })(),
      embeddingModel: process.env.GEMINI_EMBEDDING_MODEL || 'gemini-embedding-2',
      fileSearchStoreId: process.env.GEMINI_FILE_SEARCH_STORE_ID || '',
    },
    thresholds: {
      ocrMinConfidence: parseNumber(process.env.ASK_FRED_OCR_MIN_CONFIDENCE, 0.85),
      imageMinQuality: parseNumber(process.env.ASK_FRED_IMAGE_MIN_QUALITY, 0.7),
    },
    limits: {
      maxFileSizeBytes: parseNumber(process.env.ASK_FRED_MAX_FILE_SIZE_MB, 200) * 1024 * 1024,
      maxFileSizeMb: parseNumber(process.env.ASK_FRED_MAX_FILE_SIZE_MB, 200),
      maxPages: parseNumber(process.env.ASK_FRED_MAX_PAGES, 500),
      dailySpendCapUsd: parseNumber(process.env.ASK_FRED_DAILY_SPEND_CAP_USD, 5.0),
      anonQuestionsPerDay: parseNumber(process.env.ASK_FRED_ANON_QUESTIONS_PER_DAY, 10),
      freeUserQuestionsPerDay: parseNumber(process.env.ASK_FRED_FREE_USER_QUESTIONS_PER_DAY, 10),
      maxInputChars: parseNumber(process.env.ASK_FRED_MAX_INPUT_CHARS, 1000),
      maxOutputTokens: parseNumber(process.env.ASK_FRED_MAX_OUTPUT_TOKENS, 1500),
      maxConcurrentRequests: parseNumber(process.env.ASK_FRED_MAX_CONCURRENT_REQUESTS, 5),
    },
  };
}
