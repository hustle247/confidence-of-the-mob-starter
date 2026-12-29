import crypto from 'crypto';
import { getAdminSessionFromRequest } from '../../lib/ask-fred/auth.js';
import { detectBookReference, loadPrivateBookCorpus } from '../../lib/ask-fred/book-knowledge.js';
import { getAskFredConfig } from '../../lib/ask-fred/config.js';
import {
  getReaderEntitlementByEmail,
  listApprovedPublishedCorpus,
  listPresetQuestions,
  listUsageEventsSince,
  recordConversationTurn,
} from '../../lib/ask-fred/db.js';
import { findMatchingApprovedPreset } from '../../lib/ask-fred/presets.js';
import { getReaderSessionFromRequest } from '../../lib/ask-fred/reader-auth.js';
import { askFredResearch } from '../../lib/ask-fred/retrieval.js';
import {
  countVisitorQuestionsInEvents,
  getStartOfDayIso,
  hashVisitorIdentifier,
} from '../../lib/ask-fred/usage.js';

function getVisitorIdentifier(req) {
  const forwarded = req.headers?.['x-forwarded-for'];
  const ip = Array.isArray(forwarded)
    ? forwarded[0]
    : String(forwarded || req.socket?.remoteAddress || 'unknown').split(',')[0].trim();
  const ua = String(req.headers?.['user-agent'] || '').slice(0, 80);
  return `${ip}|${ua}`;
}

function buildFollowUpSuggestions(citations = [], insufficientEvidence = false) {
  if (insufficientEvidence || citations.length === 0) {
    return [
      'Which approved documents are currently available in the archive?',
      'What dates and locations appear in the indexed records?',
    ];
  }
  const first = citations[0];
  const suggestions = [];
  if (first?.document_title) {
    suggestions.push(`What else is documented in "${first.document_title}"?`);
  }
  if (first?.document_date_raw) {
    suggestions.push(`What other records mention events around ${first.document_date_raw}?`);
  }
  suggestions.push('Are there any conflicting accounts or unverified details in these records?');
  return suggestions.slice(0, 3);
}

function writeSseEvent(res, eventName, payload) {
  if (res.writableEnded) return;
  res.write(`event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`);
  if (typeof res.flush === 'function') {
    res.flush();
  }
}

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', ['POST']);
    return res.status(405).json({ error: 'Method Not Allowed' });
  }

  const config = getAskFredConfig();
  const adminSession = getAdminSessionFromRequest(req, config);
  const readerSession = getReaderSessionFromRequest(req, config);
  const isAdmin = Boolean(adminSession || readerSession?.isAdmin);

  if (!config.features.publicPreviewEnabled && !isAdmin) {
    return res.status(403).json({
      error: 'Ask Fred live research is currently in private preview.',
      previewLocked: true,
    });
  }

  if (config.features.requireReaderAccount && !readerSession && !isAdmin) {
    return res.status(401).json({
      error: 'Please create a free account or sign in to ask Fred.',
      authRequired: true,
    });
  }

  const {
    question,
    message,
    history = [],
    advancedMode = false,
    conversationId = null,
    stream = false,
  } = req.body || {};
  const promptText = String(question ?? message ?? '').trim();

  if (!promptText) {
    return res.status(400).json({ error: 'Please enter a research question.' });
  }

  const wantsStream =
    Boolean(stream) ||
    String(req.headers?.accept || '').toLowerCase().includes('text/event-stream');

  let sseStarted = false;

  try {
    const activeEmail = readerSession?.email || adminSession?.email || null;
    const visitorId = activeEmail || getVisitorIdentifier(req);
    const visitorHash = hashVisitorIdentifier(visitorId);
    const allowSynthetic = config.providerMode === 'mock';

    // Kick off heavy corpus loads in parallel WITHOUT blocking Gemini startup
    const startOfDayIso = getStartOfDayIso('America/New_York');
    const corpusPromise = listApprovedPublishedCorpus({ allowSynthetic }, config);
    const bookCorpusPromise = loadPrivateBookCorpus({ allowSynthetic }, config).catch(() => []);

    // Fast lightweight metadata prefetch (entitlement, presets, today's usage events)
    const [entitlement, preloadedPresets, preloadedTodayEvents] = await Promise.all([
      activeEmail && !isAdmin
        ? getReaderEntitlementByEmail(activeEmail, config).catch(() => null)
        : Promise.resolve(null),
      listPresetQuestions(config).catch(() => []),
      listUsageEventsSince(startOfDayIso, config).catch(() => []),
    ]);

    const usedTodayBefore = countVisitorQuestionsInEvents(preloadedTodayEvents, visitorHash);
    const dailyLimit =
      activeEmail && !isAdmin
        ? entitlement?.daily_question_limit ?? config.limits.freeUserQuestionsPerDay
        : null;

    // 1. Check pre-approved Preset Questions FIRST (instant, $0 AI cost, does NOT count toward daily quota)
    // Only await corpusPromise early if a preset question text actually matches
    const normalizedPrompt = promptText.toLowerCase().replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
    const possiblePresetMatch = preloadedPresets.some(
      (p) =>
        p.is_enabled &&
        p.status === 'approved' &&
        String(p.question || '')
          .toLowerCase()
          .replace(/[^a-z0-9\s]/g, ' ')
          .replace(/\s+/g, ' ')
          .trim() === normalizedPrompt
    );

    const matchedPreset = possiblePresetMatch
      ? await findMatchingApprovedPreset(
          promptText,
          { allowSynthetic, preloadedPresets, preloadedCorpus: await corpusPromise },
          config
        )
      : null;

    if (matchedPreset) {
      const preloadedBookCorpus = await bookCorpusPromise;
      const bookReference = detectBookReference(promptText, preloadedBookCorpus);
      const presetCitations = Array.isArray(matchedPreset.citations) ? matchedPreset.citations : [];
      const presetFollowUps =
        Array.isArray(matchedPreset.suggested_follow_ups) && matchedPreset.suggested_follow_ups.length > 0
          ? matchedPreset.suggested_follow_ups
          : buildFollowUpSuggestions(presetCitations, false);

      const isExistingConv = Boolean(
        conversationId && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(conversationId))
      );
      const resolvedConvId = isExistingConv ? String(conversationId) : crypto.randomUUID();
      const resolvedMsgId = crypto.randomUUID();

      const quota =
        dailyLimit != null && dailyLimit > 0
          ? {
              dailyLimit,
              usedToday: usedTodayBefore,
              remainingToday: Math.max(0, dailyLimit - usedTodayBefore),
            }
          : null;

      res.setHeader('Cache-Control', 'no-store');
      res.status(200).json({
        conversationId: resolvedConvId,
        messageId: resolvedMsgId,
        reply: matchedPreset.answer,
        answer: matchedPreset.answer,
        citations: presetCitations,
        insufficientEvidence: false,
        suggestedFollowUps: presetFollowUps,
        bookReference,
        isPreset: true,
        validation: { valid: true, quotesChecked: 0, unverifiedQuotes: [], droppedSourcesCount: 0 },
        quota,
        meta: {
          model: 'preset_approved',
          latencyMs: 5,
          cached: true,
          isPreset: true,
        },
      });

      // Persist preset turn AFTER sending the response
      try {
        await recordConversationTurn(
          {
            conversationId: isExistingConv ? resolvedConvId : null,
            createConversationId: isExistingConv ? null : resolvedConvId,
            assistantMessageId: resolvedMsgId,
            visitorHash,
            userId: entitlement?.user_id || readerSession?.userId || null,
            userEmail: activeEmail,
            userName: entitlement?.full_name || readerSession?.name || null,
            interestReason: entitlement?.interest_reason || readerSession?.reason || null,
            userQuestion: promptText,
            assistantAnswer: matchedPreset.answer,
            citations: presetCitations,
            modelUsed: 'preset_approved',
            insufficientEvidence: false,
            latencyMs: 5,
            inputTokens: 0,
            outputTokens: 0,
            estimatedCostUsd: 0,
            validationSummary: {
              valid: true,
              is_preset: true,
              preset_id: matchedPreset.id,
              source: 'preset',
            },
          },
          config
        );
      } catch (logErr) {
        console.warn('[Public Ask Fred] Preset log skipped:', logErr.message);
      }
      return;
    }

    // 2. Per-account free-tier daily question limit (applies only to live Gemini calls)
    if (dailyLimit != null && dailyLimit > 0 && usedTodayBefore >= dailyLimit) {
      return res.status(429).json({
        error: `You have used all ${dailyLimit} free Ask Fred questions for today. Check back tomorrow, or use "Search the Box" anytime for unlimited document search.`,
        reason: 'account_daily_limit',
        fallbackModeAvailable: 'search_the_box',
      });
    }

    // 3. Optional SSE status channel — NEVER emit unverified answer text before full check passes
    if (wantsStream && typeof res.write === 'function') {
      sseStarted = true;
      res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache, no-transform');
      res.setHeader('Connection', 'keep-alive');
      res.setHeader('X-Accel-Buffering', 'no');
      if (typeof res.flushHeaders === 'function') res.flushHeaders();
      writeSseEvent(res, 'status', { message: "Searching Fred's documents…" });
    }

    const result = await askFredResearch({
      question: promptText,
      history: Array.isArray(history) ? history.slice(-6) : [],
      // Advanced Pro model reserved for admins / future entitled tiers
      advancedMode: Boolean(advancedMode) && (isAdmin || Boolean(entitlement?.allow_advanced_model)),
      visitorId,
      isAdmin,
      allowSynthetic,
      preloadedCorpusPromise: corpusPromise,
      preloadedTodayEvents,
      onDelta: null,
      deferUsageRecord: true,
      config,
    });

    if (!result.ok) {
      const errPayload = {
        error: result.error,
        reason: result.reason || null,
        fallbackModeAvailable: result.fallbackModeAvailable || 'search_the_box',
      };
      if (sseStarted) {
        writeSseEvent(res, 'error', errPayload);
        return res.end();
      }
      return res.status(result.statusCode || 400).json(errPayload);
    }

    const preloadedBookCorpus = await bookCorpusPromise;
    const bookReference = detectBookReference(promptText, preloadedBookCorpus);

    // When the public digitized archive doesn't cover the topic yet, but the private book DOES,
    // replace the generic refusal with a clear, non-contradictory bridge to the book.
    const isBookOnlyHit = Boolean(result.insufficientEvidence && bookReference?.mentioned);
    const displayAnswer = isBookOnlyHit
      ? "I don't have a digitized document on this in the online archive yet — **but this is covered in *Confidence of the Mob*.**\n\nWe're continually digitizing and releasing records from Fred G. Pastore's original box. In the meantime, you can read the full story in the book below."
      : result.answer;

    const enrichedBookReference = bookReference
      ? {
          ...bookReference,
          bookOnly: isBookOnlyHit,
          ctaText: isBookOnlyHit
            ? 'Read the full story in Confidence of the Mob.'
            : "Want the full story? This is also covered in Confidence of the Mob — grab a copy if you haven't yet.",
        }
      : null;

    // Pre-generate IDs so the response can be sent BEFORE database writes run
    const isExistingConv = Boolean(
      conversationId && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(conversationId))
    );
    const resolvedConvId = isExistingConv ? String(conversationId) : crypto.randomUUID();
    const resolvedMsgId = crypto.randomUUID();

    // Compute updated quota in memory (avoids an extra Supabase round-trip)
    const usedTodayAfter = result.cached ? usedTodayBefore : usedTodayBefore + 1;
    const quota =
      dailyLimit != null && dailyLimit > 0
        ? {
            dailyLimit,
            usedToday: usedTodayAfter,
            remainingToday: Math.max(0, dailyLimit - usedTodayAfter),
          }
        : null;

    const finalPayload = {
      conversationId: resolvedConvId,
      messageId: resolvedMsgId,
      reply: displayAnswer,
      answer: displayAnswer,
      citations: result.citations,
      insufficientEvidence: result.insufficientEvidence,
      suggestedFollowUps: buildFollowUpSuggestions(result.citations, result.insufficientEvidence),
      bookReference: enrichedBookReference,
      validation: result.validation,
      quota,
      meta: {
        model: result.meta.model,
        latencyMs: result.meta.latencyMs,
        cached: Boolean(result.cached),
      },
    };

    // Send verified answer to reader FIRST, then persist usage & conversation to DB
    if (sseStarted) {
      writeSseEvent(res, 'final', finalPayload);
      res.end();
    } else {
      res.setHeader('Cache-Control', 'no-store');
      res.status(200).json(finalPayload);
    }

    const persistUsageFn =
      typeof result.persistUsage === 'function' ? result.persistUsage : () => Promise.resolve();
    const persistTurnFn = () =>
      recordConversationTurn(
        {
          conversationId: isExistingConv ? resolvedConvId : null,
          createConversationId: isExistingConv ? null : resolvedConvId,
          assistantMessageId: resolvedMsgId,
          visitorHash,
          userId: entitlement?.user_id || readerSession?.userId || null,
          userEmail: activeEmail,
          userName: entitlement?.full_name || readerSession?.name || null,
          interestReason: entitlement?.interest_reason || readerSession?.reason || null,
          userQuestion: promptText,
          assistantAnswer: displayAnswer,
          citations: result.citations,
          modelUsed: result.meta?.model || null,
          insufficientEvidence: Boolean(result.insufficientEvidence),
          latencyMs: result.meta?.latencyMs ?? null,
          inputTokens: result.meta?.inputTokens || 0,
          outputTokens: (result.meta?.outputTokens || 0) + (result.meta?.thinkingTokens || 0),
          estimatedCostUsd: result.meta?.estimatedCostUsd || 0,
          validationSummary: {
            ...(result.validation || {}),
            provider: result.meta?.provider || null,
            source: isAdmin ? 'admin_preview' : 'public_ask_fred',
            book_mentioned: Boolean(bookReference?.mentioned),
          },
        },
        config
      ).catch((logErr) => {
        console.warn('[Public Ask Fred] Conversation log skipped:', logErr.message);
      });

    if (config.providers.useSupabase) {
      await Promise.all([persistUsageFn(), persistTurnFn()]);
    } else {
      // Avoid read-modify-write race on local mock db.json
      await persistUsageFn();
      await persistTurnFn();
    }
    return;
  } catch (err) {
    console.error('[Public Ask Fred Error]', err);
    const errPayload = {
      error:
        'Ask Fred AI research is temporarily unavailable. You can still search all approved documents using "Search the Box."',
      fallbackModeAvailable: 'search_the_box',
    };
    if (sseStarted) {
      writeSseEvent(res, 'error', errPayload);
      return res.end();
    }
    return res.status(503).json(errPayload);
  }
}
