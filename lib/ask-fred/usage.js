import crypto from 'crypto';
import { getAskFredConfig } from './config.js';
import { appendUsageEvent, listUsageEventsSince } from './db.js';

// Verified 2026/2027 Paid Tier rates (USD per 1M tokens)
const MODEL_RATES_PER_1M = {
  'gemini-3.5-flash-lite': { input: 0.3, output: 2.5 },
  'gemini-3.1-flash-lite': { input: 0.3, output: 2.5 },
  'gemini-3.8-flash': { input: 1.5, output: 7.5 },
  'gemini-3.1-pro-preview': { input: 2.0, output: 12.0 },
  'gemini-embedding-2': { input: 0.15, output: 0 },
  'gemini-embedding-001': { input: 0.15, output: 0 },
};

// In-memory TTL cache for public retrieval responses (invalidated on any archive change)
const retrievalCache = new Map();
let archiveCacheEpoch = 1;
let activeConcurrentRequests = 0;

export function getArchiveCacheEpoch() {
  return archiveCacheEpoch;
}

/**
 * Call whenever any document is published, redacted, unpublished, or reindexed
 * so stale answers or removed documents can never be served from cache.
 */
export function invalidateArchiveCaches() {
  archiveCacheEpoch += 1;
  retrievalCache.clear();
  return archiveCacheEpoch;
}

export function getCachedRetrieval(cacheKey) {
  const entry = retrievalCache.get(cacheKey);
  if (!entry) return null;
  if (entry.epoch !== archiveCacheEpoch || entry.expiresAt < Date.now()) {
    retrievalCache.delete(cacheKey);
    return null;
  }
  return entry.value;
}

export function setCachedRetrieval(cacheKey, value, ttlMs = 5 * 60 * 1000) {
  if (retrievalCache.size > 200) {
    const oldestKey = retrievalCache.keys().next().value;
    if (oldestKey) retrievalCache.delete(oldestKey);
  }
  retrievalCache.set(cacheKey, {
    epoch: archiveCacheEpoch,
    expiresAt: Date.now() + ttlMs,
    value,
  });
}

export function estimateTokenCount(text = '') {
  return Math.max(1, Math.ceil(String(text || '').length / 4));
}

export function estimateModelCostUsd(model, inputTokens = 0, outputTokens = 0) {
  const rate = MODEL_RATES_PER_1M[model] || MODEL_RATES_PER_1M['gemini-3.8-flash'];
  const cost = (inputTokens / 1_000_000) * rate.input + (outputTokens / 1_000_000) * rate.output;
  return Number(cost.toFixed(6));
}

export function hashVisitorIdentifier(rawIdentifier = '') {
  return crypto.createHash('sha256').update(String(rawIdentifier || 'anonymous')).digest('hex').slice(0, 24);
}

export function acquireConcurrencySlot(config = getAskFredConfig()) {
  if (activeConcurrentRequests >= config.limits.maxConcurrentRequests) {
    return false;
  }
  activeConcurrentRequests += 1;
  return true;
}

export function releaseConcurrencySlot() {
  activeConcurrentRequests = Math.max(0, activeConcurrentRequests - 1);
}

/**
 * Computes the exact ISO-8601 UTC timestamp for 00:00:00 (midnight) in the given IANA timezone
 * (default: America/New_York), accurately handling both EST (UTC-5) and EDT (UTC-4).
 */
export function getStartOfDayIso(timeZone = 'America/New_York', now = new Date()) {
  const dateFmt = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  const dParts = Object.fromEntries(
    dateFmt.formatToParts(now).filter((p) => p.type !== 'literal').map((p) => [p.type, Number(p.value)])
  );

  // Target wall-clock midnight in the timezone
  const targetUtcWallMs = Date.UTC(dParts.year, dParts.month - 1, dParts.day, 0, 0, 0);
  const fullFmt = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  });

  // Iteratively converge to exact UTC instant whose wall-clock in `timeZone` is 00:00:00
  let guessMs = targetUtcWallMs + 5 * 60 * 60 * 1000;
  for (let i = 0; i < 3; i += 1) {
    const p = Object.fromEntries(
      fullFmt
        .formatToParts(new Date(guessMs))
        .filter((x) => x.type !== 'literal')
        .map((x) => [x.type, Number(x.value)])
    );
    const actualWallMs = Date.UTC(p.year, p.month - 1, p.day, p.hour % 24, p.minute, p.second);
    const diffMs = targetUtcWallMs - actualWallMs;
    if (diffMs === 0) break;
    guessMs += diffMs;
  }
  return new Date(guessMs).toISOString();
}

export function countVisitorQuestionsInEvents(events = [], visitorHash) {
  if (!visitorHash) return 0;
  return (events || []).filter(
    (ev) => ev.event_type === 'qa_query' && ev.visitor_hash === visitorHash && ev.status === 'ok'
  ).length;
}

export async function countVisitorQuestionsToday(visitorHash, config = getAskFredConfig()) {
  if (!visitorHash) return 0;
  const startOfDayIso = getStartOfDayIso('America/New_York');
  const todayEvents = await listUsageEventsSince(startOfDayIso, config);
  return countVisitorQuestionsInEvents(todayEvents, visitorHash);
}

/**
 * Checks daily global spend cap and per-visitor question rate limit before calling Gemini.
 */
export async function checkUsageLimits({
  visitorHash = null,
  isAdmin = false,
  dailyLimitOverride = null,
  preloadedTodayEvents = null,
  config = getAskFredConfig(),
}) {
  const todayEvents =
    preloadedTodayEvents ?? (await listUsageEventsSince(getStartOfDayIso('America/New_York'), config));

  const todaySpendUsd = todayEvents.reduce(
    (sum, ev) => sum + (Number(ev.estimated_cost_usd) || 0),
    0
  );

  if (todaySpendUsd >= config.limits.dailySpendCapUsd) {
    return {
      allowed: false,
      reason: 'spend_capped',
      message:
        'Daily AI research budget has been reached. Traditional "Search the Box" archive search remains fully available.',
      todaySpendUsd: Number(todaySpendUsd.toFixed(4)),
      dailySpendCapUsd: config.limits.dailySpendCapUsd,
    };
  }

  if (!isAdmin && visitorHash) {
    const visitorQuestionsToday = todayEvents.filter(
      (ev) => ev.event_type === 'qa_query' && ev.visitor_hash === visitorHash && ev.status === 'ok'
    ).length;
    const maxQuestions = dailyLimitOverride ?? config.limits.anonQuestionsPerDay;

    if (visitorQuestionsToday >= maxQuestions) {
      return {
        allowed: false,
        reason: 'rate_limited',
        message: `You have reached the daily limit of ${maxQuestions} Ask Fred AI questions. You can continue searching the full archive using "Search the Box."`,
        visitorQuestionsToday,
        maxQuestions,
      };
    }
  }

  return {
    allowed: true,
    todaySpendUsd: Number(todaySpendUsd.toFixed(4)),
    dailySpendCapUsd: config.limits.dailySpendCapUsd,
  };
}

export async function recordUsage(event, config = getAskFredConfig()) {
  return appendUsageEvent(event, config);
}

export async function getUsageSummary(config = getAskFredConfig()) {
  const startOfDayIso = getStartOfDayIso('America/New_York');
  const thirtyDaysAgoIso = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();

  const events30d = await listUsageEventsSince(thirtyDaysAgoIso, config);
  const eventsToday = events30d.filter((e) => (e.created_at || '') >= startOfDayIso);

  const sumCost = (arr) => Number(arr.reduce((s, e) => s + (Number(e.estimated_cost_usd) || 0), 0).toFixed(5));
  const sumTokens = (arr, field) => arr.reduce((s, e) => s + (Number(e[field]) || 0), 0);

  const qaEvents = events30d.filter((e) => e.event_type === 'qa_query' && e.status === 'ok');
  const avgLatencyMs = qaEvents.length
    ? Math.round(qaEvents.reduce((s, e) => s + (Number(e.latency_ms) || 0), 0) / qaEvents.length)
    : 0;

  return {
    todaySpendUsd: sumCost(eventsToday),
    dailySpendCapUsd: config.limits.dailySpendCapUsd,
    spendCapPercent: Math.min(
      100,
      Math.round((sumCost(eventsToday) / Math.max(0.01, config.limits.dailySpendCapUsd)) * 100)
    ),
    last30DaysSpendUsd: sumCost(events30d),
    queriesToday: eventsToday.filter((e) => e.event_type === 'qa_query').length,
    queries30d: qaEvents.length,
    indexingOps30d: events30d.filter((e) => e.event_type === 'index_upload').length,
    totalInputTokens30d: sumTokens(events30d, 'input_tokens'),
    totalOutputTokens30d: sumTokens(events30d, 'output_tokens'),
    avgQaLatencyMs: avgLatencyMs,
    cacheEpoch: archiveCacheEpoch,
    recentEvents: events30d.slice(0, 20),
  };
}
