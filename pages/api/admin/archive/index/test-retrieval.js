import { requireAdmin } from '../../../../../lib/ask-fred/auth.js';
import { recordConversationTurn } from '../../../../../lib/ask-fred/db.js';
import { askFredResearch } from '../../../../../lib/ask-fred/retrieval.js';
import { searchTheBox } from '../../../../../lib/ask-fred/search-box.js';
import { hashVisitorIdentifier } from '../../../../../lib/ask-fred/usage.js';

export default async function handler(req, res) {
  const session = requireAdmin(req, res);
  if (!session) return;

  if (req.method !== 'POST') {
    res.setHeader('Allow', ['POST']);
    return res.status(405).json({ error: 'Method Not Allowed' });
  }

  try {
    const { mode = 'ask_fred', question = '', fuzzy = false, advancedMode = false } = req.body || {};

    if (mode === 'search_box') {
      const result = await searchTheBox({
        q: question,
        fuzzy: Boolean(fuzzy),
        allowSynthetic: true,
      });
      return res.status(200).json({ mode: 'search_box', ...result });
    }

    const result = await askFredResearch({
      question,
      advancedMode: Boolean(advancedMode),
      visitorId: session.email,
      isAdmin: true,
      allowSynthetic: true,
    });

    if (result.ok) {
      try {
        await recordConversationTurn({
          visitorHash: hashVisitorIdentifier(session.email),
          userEmail: session.email,
          userName: 'Archive Administrator',
          interestReason: 'researcher',
          userQuestion: question,
          assistantAnswer: result.answer,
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
            source: 'admin_lab',
          },
        });
      } catch (logErr) {
        console.warn('[Admin Retrieval Test] Conversation log skipped:', logErr.message);
      }
    }

    return res.status(result.ok ? 200 : result.statusCode || 400).json({
      mode: 'ask_fred',
      ...result,
    });
  } catch (err) {
    console.error('[Admin Retrieval Test Error]', err);
    return res.status(500).json({ error: err.message || 'Retrieval test failed.' });
  }
}
