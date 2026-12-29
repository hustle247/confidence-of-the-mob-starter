import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import SafeMarkdown from './SafeMarkdown';

const CHAT_STORAGE_KEY = 'ask_fred_chat_state_v1';

function formatClassification(val = '') {
  return String(val || 'original_archive_document').replace(/_/g, ' ');
}

export default function AskFredChat({ onSwitchToSearch, onQuotaUpdated }) {
  const [messages, setMessages] = useState([]);
  const [conversationId, setConversationId] = useState(null);
  const [starterPresets, setStarterPresets] = useState([]);
  const [pastConversations, setPastConversations] = useState([]);
  const [showHistory, setShowHistory] = useState(false);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [errorBanner, setErrorBanner] = useState(null);
  const [copiedId, setCopiedId] = useState(null);
  const [feedbackSent, setFeedbackSent] = useState({});
  const [hydrated, setHydrated] = useState(false);
  const scrollContainerRef = useRef(null);
  const latestMessageRef = useRef(null);
  const endRef = useRef(null);

  const scrollChatPanelToElement = (el) => {
    const container = scrollContainerRef.current;
    if (!container || !el) return;
    const containerRect = container.getBoundingClientRect();
    const elRect = el.getBoundingClientRect();
    const targetTop = container.scrollTop + (elRect.top - containerRect.top) - 16;
    container.scrollTo({ top: Math.max(0, targetTop), behavior: 'smooth' });
  };

  const loadPastConversations = () => {
    fetch('/api/ask-fred/conversations?limit=20')
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (Array.isArray(data?.conversations)) {
          setPastConversations(data.conversations);
        }
      })
      .catch(() => {});
  };

  // Load approved, enabled Preset Questions & user's own saved conversations
  useEffect(() => {
    fetch('/api/ask-fred/presets')
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (Array.isArray(data?.presets)) {
          setStarterPresets(data.presets);
        }
      })
      .catch(() => {});
    loadPastConversations();
  }, []);

  // Restore active conversation when returning from a cited document page
  useEffect(() => {
    try {
      const raw = window.sessionStorage.getItem(CHAT_STORAGE_KEY);
      if (raw) {
        const saved = JSON.parse(raw);
        if (Array.isArray(saved.messages) && saved.messages.length > 0) {
          setMessages(saved.messages);
        }
        if (saved.conversationId) {
          setConversationId(saved.conversationId);
        }
      }
    } catch {
      // Ignore storage errors in restricted browsing modes
    } finally {
      setHydrated(true);
    }
  }, []);

  // Persist active conversation across document viewer navigation
  useEffect(() => {
    if (!hydrated) return;
    try {
      if (messages.length === 0) {
        window.sessionStorage.removeItem(CHAT_STORAGE_KEY);
      } else {
        window.sessionStorage.setItem(
          CHAT_STORAGE_KEY,
          JSON.stringify({
            conversationId,
            messages: messages.slice(-40),
          })
        );
      }
    } catch {
      // Non-fatal
    }
  }, [hydrated, messages, conversationId]);

  const submitQuestion = async (rawQuestion) => {
    const q = String(rawQuestion || '').trim();
    if (!q || loading) return;

    setErrorBanner(null);
    const userMsg = { id: `u-${Date.now()}`, role: 'user', content: q };
    const priorHistory = messages.slice(-6).map((m) => ({ role: m.role, content: m.content }));
    const nextHistory = [...messages, userMsg];
    setMessages(nextHistory);
    setInput('');
    setLoading(true);

    const streamingId = `a-stream-${Date.now()}`;
    let streamBubbleAdded = false;

    const finalizeAssistant = (data) => {
      if (data.quota) onQuotaUpdated?.(data.quota);
      if (data.conversationId) setConversationId(data.conversationId);

      const finalMsg = {
        id: data.messageId || `a-${Date.now()}`,
        messageId: data.messageId || null,
        role: 'assistant',
        content: data.answer || data.reply || '',
        citations: data.citations || [],
        suggestedFollowUps: data.suggestedFollowUps || [],
        bookReference: data.bookReference || null,
        insufficientEvidence: Boolean(data.insufficientEvidence),
        meta: data.meta || null,
        question: q,
        streaming: false,
      };

      setMessages((prev) =>
        streamBubbleAdded
          ? prev.map((m) => (m.id === streamingId ? finalMsg : m))
          : [...prev, finalMsg]
      );
      requestAnimationFrame(() => {
        scrollChatPanelToElement(latestMessageRef.current);
      });
      loadPastConversations();
    };

    try {
      const res = await fetch('/api/ask-fred', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'text/event-stream, application/json',
        },
        body: JSON.stringify({
          question: q,
          conversationId,
          stream: true,
          history: priorHistory,
        }),
      });

      const contentType = String(res.headers.get('content-type') || '').toLowerCase();

      // SSE Streaming Path (live Gemini answers stream token-by-token)
      if (res.ok && contentType.includes('text/event-stream') && res.body) {
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        let streamedText = '';

        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });

          const events = buffer.split('\n\n');
          buffer = events.pop() || '';

          for (const rawEvent of events) {
            const eventMatch = rawEvent.match(/^event:\s*(.+)$/m);
            const dataMatch = rawEvent.match(/^data:\s*(.+)$/m);
            if (!dataMatch) continue;
            const eventName = eventMatch ? eventMatch[1].trim() : 'message';
            let payload = null;
            try {
              payload = JSON.parse(dataMatch[1]);
            } catch {
              continue;
            }

            if (eventName === 'delta' && payload?.text) {
              streamedText += payload.text;
              if (!streamBubbleAdded) {
                streamBubbleAdded = true;
                setMessages((prev) => [
                  ...prev,
                  {
                    id: streamingId,
                    role: 'assistant',
                    content: streamedText,
                    citations: [],
                    suggestedFollowUps: [],
                    streaming: true,
                    question: q,
                  },
                ]);
                requestAnimationFrame(() => {
                  scrollChatPanelToElement(latestMessageRef.current);
                });
              } else {
                setMessages((prev) =>
                  prev.map((m) => (m.id === streamingId ? { ...m, content: streamedText } : m))
                );
              }
            } else if (eventName === 'final') {
              finalizeAssistant(payload);
            } else if (eventName === 'error') {
              if (streamBubbleAdded) {
                setMessages((prev) => prev.filter((m) => m.id !== streamingId));
              }
              if (payload?.reason === 'account_daily_limit' || payload?.reason === 'rate_limited') {
                onQuotaUpdated?.({ remainingToday: 0 });
              }
              setErrorBanner({
                message: payload?.error || 'Unable to process your question right now.',
                showFallback: Boolean(payload?.fallbackModeAvailable),
              });
            }
          }
        }
        return;
      }

      // Standard JSON Path (instant Preset hits, errors, or non-streaming responses)
      const data = await res.json();
      if (!res.ok) {
        if (res.status === 429 && (data.reason === 'account_daily_limit' || data.reason === 'rate_limited')) {
          onQuotaUpdated?.({ remainingToday: 0 });
        }
        setErrorBanner({
          message: data.error || 'Unable to process your question right now.',
          showFallback: Boolean(data.fallbackModeAvailable),
        });
        return;
      }

      finalizeAssistant(data);
    } catch {
      if (streamBubbleAdded) {
        setMessages((prev) => prev.filter((m) => m.id !== streamingId));
      }
      setErrorBanner({
        message: 'Ask Fred AI research is temporarily unreachable. You can still search the approved archive directly.',
        showFallback: true,
      });
    } finally {
      setLoading(false);
    }
  };

  const handleCopy = async (msg) => {
    const citationText = (msg.citations || [])
      .map(
        (c) =>
          `- ${c.document_title}${c.document_date_raw ? ` (${c.document_date_raw})` : ''}${
            c.page_verified ? `, Page ${c.page_number}` : ''
          }`
      )
      .join('\n');
    const full = citationText ? `${msg.content}\n\nSources:\n${citationText}` : msg.content;
    try {
      await navigator.clipboard.writeText(full);
      setCopiedId(msg.id);
      setTimeout(() => setCopiedId(null), 2000);
    } catch {}
  };

  const handleFeedback = async (msg, rating) => {
    setFeedbackSent((prev) => ({ ...prev, [msg.id]: rating }));
    try {
      await fetch('/api/archive/feedback', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          messageId: msg.messageId || null,
          rating,
          question: msg.question || '',
        }),
      });
    } catch {}
  };

  const handleReset = () => {
    setMessages([]);
    setConversationId(null);
    setErrorBanner(null);
    setInput('');
    setShowHistory(false);
    try {
      window.sessionStorage.removeItem(CHAT_STORAGE_KEY);
    } catch {}
  };

  const handleLoadPastConversation = (conv) => {
    setConversationId(conv.id);
    setMessages(
      (conv.messages || []).map((m) => ({
        id: m.id,
        messageId: m.messageId || (m.role === 'assistant' ? m.id : null),
        role: m.role,
        content: m.content || '',
        citations: m.citations || [],
        insufficientEvidence: Boolean(m.insufficientEvidence),
        suggestedFollowUps: [],
      }))
    );
    setErrorBanner(null);
    setShowHistory(false);
    requestAnimationFrame(() => {
      scrollContainerRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
    });
  };

  const handleArchiveConversation = async (e, convId) => {
    e.stopPropagation();
    try {
      const res = await fetch(`/api/ask-fred/conversations?id=${encodeURIComponent(convId)}`, {
        method: 'DELETE',
      });
      if (res.ok) {
        setPastConversations((prev) => prev.filter((c) => c.id !== convId));
        if (conversationId === convId) {
          handleReset();
        }
      }
    } catch {}
  };

  return (
    <section aria-label="Ask Fred conversational research" className="space-y-6">
      {/* Approved Example Research Questions (hidden if no presets are approved) */}
      {messages.length === 0 && starterPresets.length > 0 && (
        <div className="bg-ink-2 border border-rule rounded-[6px] p-5 sm:p-6">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
            <span className="font-type text-[0.7rem] tracking-[0.16em] text-paper-dim uppercase">
              Example Research Questions
            </span>
            <span className="font-type text-[0.66rem] text-emerald-300">
              Instant pre-approved answers · Do not count toward your daily limit
            </span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            {starterPresets.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => submitQuestion(p.question)}
                className="text-left px-3.5 py-2.5 rounded-[4px] bg-ink border border-rule hover:border-paper-dim text-paper-dim hover:text-text font-type text-xs transition cursor-pointer"
              >
                <span className="text-stamp mr-1.5">›</span>
                {p.question}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Research Transcript Window */}
      <div className="bg-ink-2 rounded-[6px] border border-rule shadow-[0_25px_60px_-15px_#000e] overflow-hidden flex flex-col">
        {/* Top Bar */}
        <div className="bg-[#0d0b0a] px-5 py-3 border-b border-rule flex items-center justify-between flex-wrap gap-2">
          <div className="flex items-center gap-2.5 font-type text-[0.68rem] tracking-[0.16em] text-text-dim uppercase">
            <span className="inline-block w-2 h-2 rounded-full bg-stamp"></span>
            <span>ASK FRED · ARCHIVAL RESEARCH ASSISTANT</span>
          </div>
          <div className="flex items-center gap-3">
            {pastConversations.length > 0 && (
              <button
                type="button"
                onClick={() => setShowHistory((v) => !v)}
                className={`font-type text-[0.66rem] tracking-[0.12em] uppercase px-2.5 py-1 rounded border transition cursor-pointer ${
                  showHistory
                    ? 'bg-stamp border-stamp text-white'
                    : 'bg-ink border-rule text-paper-dim hover:text-text hover:border-paper-dim'
                }`}
              >
                Past Conversations ({pastConversations.length})
              </button>
            )}
            {messages.length > 0 && (
              <button
                type="button"
                onClick={handleReset}
                className="font-type text-[0.66rem] tracking-[0.12em] uppercase text-paper-dim hover:text-text underline cursor-pointer"
              >
                Start New Conversation
              </button>
            )}
          </div>
        </div>

        {/* Saved Past Conversations Drawer (user's own history only) */}
        {showHistory && pastConversations.length > 0 && (
          <div className="bg-ink border-b border-rule px-5 py-3.5 space-y-2 max-h-60 overflow-y-auto">
            <div className="flex items-center justify-between text-[0.64rem] font-type uppercase text-text-dim">
              <span>Your Saved Research Sessions (click to resume)</span>
              <button
                type="button"
                onClick={() => setShowHistory(false)}
                className="hover:text-text cursor-pointer"
              >
                Close ×
              </button>
            </div>
            <div className="space-y-1.5">
              {pastConversations.map((conv) => (
                <div
                  key={conv.id}
                  role="button"
                  tabIndex={0}
                  onClick={() => handleLoadPastConversation(conv)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') handleLoadPastConversation(conv);
                  }}
                  className={`flex items-center justify-between gap-3 px-3 py-2 rounded border text-left transition cursor-pointer ${
                    conv.id === conversationId
                      ? 'bg-ink-2 border-stamp text-text'
                      : 'bg-ink-2/60 border-rule hover:border-paper-dim text-paper-dim hover:text-text'
                  }`}
                >
                  <div className="min-w-0 flex-1">
                    <div className="text-xs font-semibold truncate">{conv.title}</div>
                    <div className="font-type text-[0.62rem] text-text-dim">
                      {new Date(conv.updated_at).toLocaleDateString()} · {Math.ceil((conv.message_count || 2) / 2)} Q&amp;A turn(s)
                    </div>
                  </div>
                  <button
                    type="button"
                    aria-label="Remove saved conversation"
                    onClick={(e) => handleArchiveConversation(e, conv.id)}
                    className="px-1.5 py-0.5 text-xs text-text-dim hover:text-stamp cursor-pointer shrink-0"
                  >
                    ×
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Messages */}
        <div
          ref={scrollContainerRef}
          className="p-5 sm:p-7 space-y-6 min-h-[260px] max-h-[65vh] overflow-y-auto"
        >
          {messages.length === 0 ? (
            <div className="py-8 text-center max-w-xl mx-auto space-y-2">
              <p className="font-display font-bold text-text text-lg">
                Ask a question about the approved archive.
              </p>
              <p className="text-sm text-text-dim leading-relaxed">
                Every factual claim is checked server-side against approved, published archival documents.
                If the archive does not contain enough evidence, Ask Fred will tell you rather than guess.
              </p>
            </div>
          ) : (
            messages.map((msg, idx) => (
              <div
                key={msg.id}
                ref={idx === messages.length - 1 ? latestMessageRef : null}
                className={`flex ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}
              >
                <div
                  className={`max-w-[95%] sm:max-w-[88%] p-5 rounded-[4px] ${
                    msg.role === 'user'
                      ? 'bg-stamp text-white font-display font-bold text-[0.96rem]'
                      : 'bg-ink text-text border border-rule'
                  }`}
                >
                  <div className="flex items-center justify-between gap-3 mb-2">
                    <span
                      className={`font-type text-[0.65rem] tracking-[0.16em] uppercase ${
                        msg.role === 'user' ? 'text-white/80 font-normal' : 'text-stamp'
                      }`}
                    >
                      {msg.role === 'user' ? 'RESEARCH QUERY ›' : 'ARCHIVE RESEARCH RESPONSE ›'}
                    </span>
                    {msg.role === 'assistant' && msg.meta?.latencyMs && (
                      <span className="font-type text-[0.62rem] text-text-dim">
                        {(msg.meta.latencyMs / 1000).toFixed(1)}s
                      </span>
                    )}
                  </div>

                  {msg.role === 'assistant' ? (
                    <SafeMarkdown
                      content={msg.content}
                      className="text-[0.95rem] leading-[1.7] font-body"
                    />
                  ) : (
                    <div className="whitespace-pre-line text-[0.95rem] leading-[1.7] font-body">
                      {msg.content}
                    </div>
                  )}

                  {/* Inline "In the Book" Amazon Callout (when topic is referenced in private Book Knowledge) */}
                  {msg.role === 'assistant' && msg.bookReference?.mentioned && (
                    <div className="mt-4 rounded-[4px] bg-gradient-to-r from-[#241612] via-[#1c1310] to-[#171210] border border-stamp/50 p-4 flex flex-wrap items-center justify-between gap-3">
                      <div className="space-y-0.5 min-w-0 flex-1">
                        <span className="block font-type text-[0.62rem] uppercase tracking-[0.16em] text-stamp">
                          In the Book · {msg.bookReference.bookTitle || 'Confidence of the Mob'}
                        </span>
                        <p className="text-sm text-paper leading-snug">
                          {msg.bookReference.ctaText ||
                            "It's in the book — grab a copy of Confidence of the Mob if you haven't yet."}
                        </p>
                      </div>
                      <a
                        href={msg.bookReference.amazonUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="btn btn-primary py-2 px-4 text-xs font-type uppercase tracking-[0.1em] shrink-0"
                      >
                        Get It on Amazon →
                      </a>
                    </div>
                  )}

                  {/* Verified Citations */}
                  {msg.role === 'assistant' && msg.citations?.length > 0 && (
                    <div className="mt-5 pt-4 border-t border-rule/80 space-y-2.5">
                      <span className="block font-type text-[0.66rem] tracking-[0.16em] text-paper-dim uppercase">
                        Verified Archival Sources ({msg.citations.length})
                      </span>
                      <div className="grid grid-cols-1 gap-2.5">
                        {msg.citations.map((cite, idx) => (
                          <Link
                            key={`${cite.document_id}-${cite.page_number || idx}`}
                            href={cite.internal_url}
                            className="block bg-ink-2 border border-rule hover:border-stamp rounded-[4px] p-3 transition-colors group"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="font-display font-bold text-sm text-paper group-hover:text-white">
                                <span className="text-stamp mr-1.5">■</span>
                                {cite.document_title}
                              </span>
                              <span className="font-type text-[0.62rem] uppercase px-2 py-0.5 rounded bg-ink border border-rule text-text-dim">
                                {formatClassification(cite.source_classification)}
                              </span>
                            </div>
                            <div className="font-type text-[0.66rem] text-text-dim mt-1 flex flex-wrap gap-3">
                              <span>{cite.document_date_raw || 'Date unverified'}</span>
                              <span>·</span>
                              <span className="text-paper-dim">
                                {cite.page_verified
                                  ? `Page ${cite.page_number} (Verified)`
                                  : 'Document-level citation'}
                              </span>
                              <span className="text-stamp ml-auto">Inspect Document →</span>
                            </div>
                            {cite.excerpt && (
                              <p className="text-xs text-text-dim mt-1.5 line-clamp-2 italic">
                                &ldquo;{cite.excerpt}&rdquo;
                              </p>
                            )}
                          </Link>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Suggested Follow-Ups */}
                  {msg.role === 'assistant' && msg.suggestedFollowUps?.length > 0 && (
                    <div className="mt-4 pt-3 border-t border-rule/50">
                      <span className="block font-type text-[0.64rem] uppercase tracking-[0.14em] text-text-dim mb-2">
                        Suggested Follow-Up Questions:
                      </span>
                      <div className="flex flex-wrap gap-2">
                        {msg.suggestedFollowUps.map((fq) => (
                          <button
                            key={fq}
                            type="button"
                            disabled={loading}
                            onClick={() => submitQuestion(fq)}
                            className="text-left text-xs font-type bg-ink-2 border border-rule hover:border-paper-dim text-paper-dim hover:text-text px-2.5 py-1.5 rounded cursor-pointer disabled:opacity-40"
                          >
                            › {fq}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Answer Controls: Copy & Feedback */}
                  {msg.role === 'assistant' && (
                    <div className="mt-4 pt-3 border-t border-rule/50 flex flex-wrap items-center justify-between gap-2 text-[0.68rem] font-type">
                      <button
                        type="button"
                        onClick={() => handleCopy(msg)}
                        className="text-text-dim hover:text-paper uppercase cursor-pointer"
                      >
                        {copiedId === msg.id ? '✓ Copied Answer' : 'Copy Answer'}
                      </button>

                      <div className="flex items-center gap-2">
                        {feedbackSent[msg.id] ? (
                          <span className="text-emerald-300 uppercase">
                            Thank you for your feedback ({feedbackSent[msg.id].replace(/_/g, ' ')})
                          </span>
                        ) : (
                          <>
                            <span className="text-text-dim uppercase">Was this accurate?</span>
                            <button
                              type="button"
                              onClick={() => handleFeedback(msg, 'helpful')}
                              className="px-2 py-0.5 border border-rule rounded text-text-dim hover:text-emerald-300 hover:border-emerald-700 cursor-pointer"
                            >
                              Helpful
                            </button>
                            <button
                              type="button"
                              onClick={() => handleFeedback(msg, 'unhelpful')}
                              className="px-2 py-0.5 border border-rule rounded text-text-dim hover:text-paper cursor-pointer"
                            >
                              Unhelpful
                            </button>
                            <button
                              type="button"
                              onClick={() => handleFeedback(msg, 'inaccurate')}
                              className="px-2 py-0.5 border border-rule rounded text-text-dim hover:text-stamp hover:border-stamp cursor-pointer"
                            >
                              Report Issue
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              </div>
            ))
          )}

          {loading && (
            <div className="flex justify-start">
              <div className="bg-ink border border-rule rounded-[4px] px-4 py-3 font-type text-xs text-paper-dim flex items-center gap-2">
                <span>Searching approved archive records &amp; verifying citations</span>
                <span className="terminal-cursor" aria-hidden="true" />
              </div>
            </div>
          )}

          <div ref={endRef} />
        </div>

        {/* Error / Graceful Fallback Banner */}
        {errorBanner && (
          <div role="alert" className="px-5 py-3 bg-stamp/15 border-t border-stamp/60 flex flex-wrap items-center justify-between gap-3 text-xs">
            <span className="text-text">{errorBanner.message}</span>
            {errorBanner.showFallback && onSwitchToSearch && (
              <button
                type="button"
                onClick={onSwitchToSearch}
                className="px-3 py-1.5 font-type uppercase bg-paper text-ink font-bold rounded cursor-pointer"
              >
                Open Search the Box →
              </button>
            )}
          </div>
        )}

        {/* Question Input Form */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            submitQuestion(input);
          }}
          className="p-4 sm:p-5 bg-[#0d0b0a] border-t border-rule flex flex-col sm:flex-row gap-3"
        >
          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            maxLength={1000}
            placeholder="Ask a historical question about the documents, people, dates, or events…"
            aria-label="Ask Fred a historical research question"
            className="flex-1 bg-ink border border-rule rounded-[4px] px-4 py-3 text-sm text-text placeholder:text-text-dim focus:border-stamp focus:outline-none"
          />
          <button
            type="submit"
            disabled={loading || !input.trim()}
            className="btn btn-primary py-3 px-6 shrink-0 disabled:opacity-40 cursor-pointer"
          >
            {loading ? 'Researching…' : 'Ask Fred'}
          </button>
        </form>
      </div>
    </section>
  );
}
