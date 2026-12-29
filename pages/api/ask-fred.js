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

    // Single parallel prefetch — eliminates 8+ redundant sequential Supabase round-trips
    const startOfDayIso = getStartOfDayIso('America/New_York');
    const [entitlement, preloadedPresets, preloadedCorpus, preloadedTodayEvents, preloadedBookCorpus] =
      await Promise.all([
        activeEmail && !isAdmin
          ? getReaderEntitlementByEmail(activeEmail, config).catch(() => null)
          : Promise.resolve(null),
        listPresetQuestions(config).catch(() => []),
        listApprovedPublishedCorpus({ allowSynthetic }, config),
        listUsageEventsSince(startOfDayIso, config).catch(() => []),
        loadPrivateBookCorpus({ allowSynthetic }, config).catch(() => []),
      ]);

    const bookReference = detectBookReference(promptText, preloadedBookCorpus);

    const usedTodayBefore = countVisitorQuestionsInEvents(preloadedTodayEvents, visitorHash);
    const dailyLimit =
      activeEmail && !isAdmin
        ? entitlement?.daily_question_limit ?? config.limits.freeUserQuestionsPerDay
        : null;

    // 1. Check pre-approved Preset Questions FIRST (instant, $0 AI cost, does NOT count toward daily quota)
    const matchedPreset = await findMatchingApprovedPreset(
      promptText,
      { allowSynthetic, preloadedPresets, preloadedCorpus },
      config
    );

    if (matchedPreset) {
      const presetCitations = Array.isArray(matchedPreset.citations) ? matchedPreset.citations : [];
      const presetFollowUps =
        Array.isArray(matchedPreset.suggested_follow_ups) && matchedPreset.suggested_follow_ups.length > 0
          ? matchedPreset.suggested_follow_ups
          : buildFollowUpSuggestions(presetCitations, false);

      let savedTurn = null;
      try {
        savedTurn = await recordConversationTurn(
          {
            conversationId,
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

      const quota =
        dailyLimit != null && dailyLimit > 0
          ? {
              dailyLimit,
              usedToday: usedTodayBefore,
              remainingToday: Math.max(0, dailyLimit - usedTodayBefore),
            }
          : null;

      res.setHeader('Cache-Control', 'no-store');
      return res.status(200).json({
        conversationId: savedTurn?.conversationId || conversationId || null,
        messageId: savedTurn?.assistantMessageId || null,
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
    }

    // 2. Per-account free-tier daily question limit (applies only to live Gemini calls)
    if (dailyLimit != null && dailyLimit > 0 && usedTodayBefore >= dailyLimit) {
      return res.status(429).json({
        error: `You have used all ${dailyLimit} free Ask Fred questions for today. Check back tomorrow, or use "Search the Box" anytime for unlimited document search.`,
        reason: 'account_daily_limit',
        fallbackModeAvailable: 'search_the_box',
      });
    }

    // 3. Optional SSE streaming for live Gemini generation
    let onDelta = null;
    if (wantsStream && typeof res.write === 'function') {
      sseStarted = true;
      res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache, no-transform');
      res.setHeader('Connection', 'keep-alive');
      res.setHeader('X-Accel-Buffering', 'no');
      if (typeof res.flushHeaders === 'function') res.flushHeaders();
      onDelta = (piece) => writeSseEvent(res, 'delta', { text: piece });
    }

    const result = await askFredResearch({
      question: promptText,
      history: Array.isArray(history) ? history.slice(-6) : [],
      // Advanced Pro model reserved for admins / future entitled tiers
      advancedMode: Boolean(advancedMode) && (isAdmin || Boolean(entitlement?.allow_advanced_model)),
      visitorId,
      isAdmin,
      allowSynthetic,
      preloadedCorpus,
      preloadedTodayEvents,
      onDelta,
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

    // Best-effort persistence of prompt, answer, user email/profile, and verified citations
    let savedTurn = null;
    try {
      savedTurn = await recordConversationTurn(
        {
          conversationId,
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
          outputTokens: result.meta?.outputTokens || 0,
          estimatedCostUsd: result.meta?.estimatedCostUsd || 0,
          validationSummary: {
            ...(result.validation || {}),
            provider: result.meta?.provider || null,
            source: isAdmin ? 'admin_preview' : 'public_ask_fred',
            book_mentioned: Boolean(bookReference?.mentioned),
          },
        },
        config
      );
    } catch (logErr) {
      console.warn('[Public Ask Fred] Conversation log skipped:', logErr.message);
    }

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
      conversationId: savedTurn?.conversationId || conversationId || null,
      messageId: savedTurn?.assistantMessageId || null,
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

    if (sseStarted) {
      writeSseEvent(res, 'final', finalPayload);
      return res.end();
    }

    res.setHeader('Cache-Control', 'no-store');
    return res.status(200).json(finalPayload);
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
