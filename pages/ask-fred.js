import { useState, useEffect } from 'react';
import Link from 'next/link';
import Image from 'next/image';
import Seo from '../components/Seo';
import { PAGE_META } from '../lib/seo';
import AskFredChat from '../components/ask-fred/AskFredChat';
import ReaderAuthGate from '../components/ask-fred/ReaderAuthGate';
import SearchTheBoxPanel from '../components/ask-fred/SearchTheBoxPanel';

const SAMPLE_INTERROGATIONS = [
  {
    id: 'leave-irs-1959',
    question: 'Why did Fred leave the IRS in 1959?',
    answer: 'The paper trail points to April 1959 and "Boston Special Project Four" — the codename for Fred\'s investigation into industrialist Bernard Goldfine, whose financial favors reached White House Chief of Staff Sherman Adams. When Regional Commissioner Donald Bacon ordered Fred to turn over sensitive taxpayer records to external parties, Fred filed a formal written objection refusing to compromise the integrity of the investigation. The political pressure and institutional retaliation that followed from Washington ultimately forced him out of the service — and into private accounting for the very underworld figures he once pursued.',
    citations: [
      {
        label: 'Exhibit 031 · Boston Special Project Four (Goldfine Binder, 1959)',
        docId: '031_specialprojectfourbinder_1959-10-01',
      },
      {
        label: 'Exhibit 001 · Investigative Procedures in Net Worth Cases (1955)',
        docId: '001_suggestionstogoafterracketeers_1955-05-11',
      },
    ],
  },
  {
    id: 'jfk-telegram-1961',
    question: 'What was in the April 13, 1961 telegram to JFK?',
    answer: 'On April 13, 1961, Fred Pastore sent an urgent Western Union telegram directly to Attorney General Robert F. Kennedy at the Justice Department — copying President John F. Kennedy at the White House. In it, Fred requested an immediate, personal audience regarding critical new developments in the Bernard Goldfine tax fraud and political corruption case. Presidential Appointments Secretary Kenneth O\'Donnell acknowledged receipt from the West Wing, but the meeting was buried before Fred could testify to what he knew.',
    citations: [
      {
        label: 'Exhibit 030 · Western Union Telegram to JFK & RFK (April 13, 1961)',
        docId: '030_Telegramtofjkrfk_1961-04-13',
      },
      {
        label: 'Exhibit 031 · Boston Special Project Four (Goldfine Binder)',
        docId: '031_specialprojectfourbinder_1959-10-01',
      },
    ],
  },
  {
    id: 'eliot-ness-boston',
    question: 'Why did they call him the Eliot Ness of Boston?',
    answer: 'As Group Supervisor and designated Racketeer Liaison Officer for the Boston IRS Intelligence Division, Fred Pastore pioneered military-style raids against New England\'s entrenched gambling syndicates. From dismantling the Raytheon plant betting ring featured in Confidential Magazine to staging multi-city moving-van raids out of Howard Johnson\'s parking lots and compiling the master dossier on Boston\'s top mobsters, his relentless pursuit of the Patriarca crime family earned him the press moniker "the Eliot Ness of Boston."',
    citations: [
      {
        label: 'Exhibit 034 · Howard Johnson\'s Gambling Raids Memo (Jan 27, 1961)',
        docId: '034_gambling_raid_howard_johnsons_1961-01-27',
      },
      {
        label: 'Exhibit 009 · Confidential Magazine: The Raytheon Raid (1958)',
        docId: '009_confidentialmagazineraytheonraid_1958-04-05',
      },
      {
        label: 'Exhibit 025 · Evaluation of Boston Racketeers Dossier (1961)',
        docId: '025_evaluationofbostonracketeers_1961-03-10',
      },
    ],
  },
];

const PUBLIC_PREVIEW_FLAG =
  process.env.NEXT_PUBLIC_ASK_FRED_PUBLIC_PREVIEW_ENABLED === 'true';

export default function AskFred() {
  const [liveUnlocked, setLiveUnlocked] = useState(PUBLIC_PREVIEW_FLAG);
  const [isAdminPreview, setIsAdminPreview] = useState(false);
  const [researchMode, setResearchMode] = useState('ask_fred'); // 'ask_fred' | 'search_box'

  const selectResearchMode = (mode) => {
    setResearchMode(mode);
    try {
      window.sessionStorage.setItem('ask_fred_mode_v1', mode);
    } catch {}
  };

  useEffect(() => {
    try {
      const savedMode = window.sessionStorage.getItem('ask_fred_mode_v1');
      if (savedMode === 'ask_fred' || savedMode === 'search_box') {
        setResearchMode(savedMode);
      }
    } catch {}
  }, []);
  const [readerAuth, setReaderAuth] = useState({
    loading: true,
    authenticated: false,
    requireAccount: true,
    user: null,
  });
  const [recoveryToken, setRecoveryToken] = useState(null);
  const [expiredLinkNotice, setExpiredLinkNotice] = useState(null);

  // Pre-release static preview state (shown when public preview flag is false & non-admin)
  const [activeId, setActiveId] = useState(SAMPLE_INTERROGATIONS[0].id);
  const [sampleMessages, setSampleMessages] = useState([
    {
      role: 'assistant',
      content:
        'I am the Ask Fred AI research assistant for the archive of Supervisory Agent Fred G. Pastore. Select a sample interrogation below to inspect the declassified records from "The Box."',
      citations: [],
    },
    { role: 'user', content: SAMPLE_INTERROGATIONS[0].question },
    {
      role: 'assistant',
      content: SAMPLE_INTERROGATIONS[0].answer,
      citations: SAMPLE_INTERROGATIONS[0].citations,
    },
  ]);

  const loadReaderSession = async () => {
    try {
      // Handle Supabase redirect hashes/query errors (magic link, password recovery, or expired link)
      if (typeof window !== 'undefined') {
        const hashParams = new URLSearchParams(
          window.location.hash.startsWith('#') ? window.location.hash.slice(1) : ''
        );
        const searchParams = new URLSearchParams(window.location.search);

        const linkError = hashParams.get('error') || searchParams.get('error');
        const linkErrorCode = hashParams.get('error_code') || searchParams.get('error_code');
        const linkErrorDesc =
          hashParams.get('error_description') || searchParams.get('error_description');
        const accessToken = hashParams.get('access_token');
        const linkType = hashParams.get('type');

        if (linkError || linkErrorCode) {
          window.history.replaceState(null, '', window.location.pathname);
          const friendly =
            linkErrorCode === 'otp_expired' || /expired|invalid|used/i.test(linkErrorDesc || '')
              ? 'This sign-in or password reset link has expired or has already been used. Request a fresh link below.'
              : linkErrorDesc || 'This link is no longer valid. Request a fresh link below.';
          setExpiredLinkNotice(friendly);
        } else if (accessToken && linkType === 'recovery') {
          // Password reset link -> show "Set a New Password" screen
          window.history.replaceState(null, '', window.location.pathname);
          setRecoveryToken(accessToken);
        } else if (accessToken) {
          // Magic link or email confirmation -> exchange for HttpOnly reader session
          window.history.replaceState(null, '', window.location.pathname);
          const exRes = await fetch('/api/ask-fred/auth', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action: 'magic_exchange', accessToken }),
          });
          if (!exRes.ok) {
            const exData = await exRes.json().catch(() => ({}));
            setExpiredLinkNotice(
              exData.error ||
                'This sign-in link has expired or has already been used. Request a fresh link below.'
            );
          }
        }
      }

      const res = await fetch('/api/ask-fred/auth');
      if (res.ok) {
        const data = await res.json();
        setReaderAuth({
          loading: false,
          authenticated: Boolean(data.authenticated),
          requireAccount: data.requireAccount !== false,
          user: data.user || null,
        });
        return;
      }
    } catch {
      // Non-fatal
    }
    setReaderAuth((prev) => ({ ...prev, loading: false }));
  };

  useEffect(() => {
    loadReaderSession();
    if (PUBLIC_PREVIEW_FLAG) {
      setLiveUnlocked(true);
      return;
    }
    // Allow signed-in administrator to test the live research experience in private preview
    fetch('/api/admin/archive/auth')
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (data?.authenticated) {
          setLiveUnlocked(true);
          setIsAdminPreview(true);
        }
      })
      .catch(() => {});
  }, []);

  const handleReaderLogout = async () => {
    await fetch('/api/ask-fred/auth', { method: 'DELETE' });
    try {
      window.sessionStorage.removeItem('ask_fred_chat_state_v1');
      window.sessionStorage.removeItem('ask_fred_search_state_v1');
    } catch {}
    await loadReaderSession();
  };

  const handleSelectSample = (item) => {
    setActiveId(item.id);
    setSampleMessages([
      {
        role: 'assistant',
        content:
          'I am the Ask Fred AI research assistant for the archive of Supervisory Agent Fred G. Pastore. Select a sample interrogation below to inspect the declassified records from "The Box."',
        citations: [],
      },
      { role: 'user', content: item.question },
      { role: 'assistant', content: item.answer, citations: item.citations },
    ]);
  };

  const scrollToSignup = () => {
    const footerEl = document.getElementById('footer-newsletter');
    if (footerEl) {
      footerEl.scrollIntoView({ behavior: 'smooth' });
      setTimeout(() => {
        const emailInput = footerEl.querySelector('input[type="email"]');
        if (emailInput) emailInput.focus();
      }, 500);
    }
  };

  return (
    <>
      <Seo meta={PAGE_META['/ask-fred']} />

      <main className="max-w-[1060px] mx-auto px-4 sm:px-6 py-12 md:py-16 space-y-10">
        {/* Cinematic Archival Hero */}
        <section className="grid grid-cols-1 md:grid-cols-[1.3fr_0.7fr] gap-8 items-center border-b border-rule pb-10">
          <div>
            <div className="flex flex-wrap items-center gap-2.5 mb-3">
              <span className="stamp text-[0.76rem]">
                {liveUnlocked ? 'Historical Research Archive' : 'Digital Archive · Private Preview'}
              </span>
              {isAdminPreview && (
                <span className="px-2.5 py-0.5 rounded bg-paper/15 border border-paper-dim/50 font-type text-[0.65rem] uppercase text-paper">
                  Admin Private Preview Active
                </span>
              )}
            </div>

            <h1 className="font-display font-black text-[clamp(2.4rem,5vw,3.8rem)] leading-[1.02] tracking-[-0.02em] text-text">
              ASK FRED
            </h1>
            <p className="font-display font-bold text-lg sm:text-xl text-paper-dim mt-3 leading-snug">
              Explore the documents, people and events inside Fred G. Pastore&apos;s original archive.
            </p>
            <p className="text-text-dim text-[0.98rem] mt-3 leading-relaxed max-w-2xl">
              For decades, a collection of documents remained inside a Florida citrus box. Now, you
              can explore the records, investigate connections and uncover the stories within them.
            </p>

            {/* Clear AI Research Assistant Disclosure */}
            <p className="mt-4 pt-3 border-t border-rule/70 font-type text-[0.7rem] text-text-dim leading-relaxed">
              DISCLOSURE: Ask Fred is an AI-powered historical research assistant grounded in
              approved archival materials from Fred G. Pastore&apos;s collection. Responses are
              AI-generated research summaries with source citations — not Fred G. Pastore himself
              or his personal words.
            </p>
          </div>

          <div className="relative rounded-[6px] overflow-hidden border border-rule shadow-2xl aspect-[4/3] bg-ink-2">
            <Image
              src="/images/thebox.jpg"
              alt="The original Florida citrus box holding Fred G. Pastore's historical archive"
              fill
              className="object-cover"
              sizes="(max-width: 768px) 100vw, 360px"
            />
            <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-ink via-ink/70 to-transparent p-3.5">
              <span className="font-type text-[0.64rem] tracking-[0.16em] uppercase text-paper">
                Original Archive · The Florida Citrus Box
              </span>
            </div>
          </div>
        </section>

        {/* LIVE TWO-MODE RESEARCH EXPERIENCE (Feature Flagged / Admin Preview) */}
        {liveUnlocked ? (
          <div className="space-y-6">
            {/* Mode Switcher */}
            <div
              className="flex flex-wrap items-center justify-between gap-3 border-b border-rule pb-4"
              role="tablist"
              aria-label="Archive research modes"
            >
              <div className="flex flex-wrap gap-2.5">
                <button
                  type="button"
                  role="tab"
                  aria-selected={researchMode === 'ask_fred'}
                  onClick={() => selectResearchMode('ask_fred')}
                  className={`px-5 py-2.5 rounded-[4px] font-type text-xs uppercase tracking-[0.14em] border transition cursor-pointer ${
                    researchMode === 'ask_fred'
                      ? 'bg-stamp border-stamp text-white shadow-[0_6px_20px_-6px_#c8372d99]'
                      : 'bg-ink-2 border-rule text-paper-dim hover:text-text hover:border-paper-dim'
                  }`}
                >
                  Mode A · Ask Fred (AI Research)
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={researchMode === 'search_box'}
                  onClick={() => selectResearchMode('search_box')}
                  className={`px-5 py-2.5 rounded-[4px] font-type text-xs uppercase tracking-[0.14em] border transition cursor-pointer ${
                    researchMode === 'search_box'
                      ? 'bg-stamp border-stamp text-white shadow-[0_6px_20px_-6px_#c8372d99]'
                      : 'bg-ink-2 border-rule text-paper-dim hover:text-text hover:border-paper-dim'
                  }`}
                >
                  Mode B · Search the Box (Full Archive)
                </button>
              </div>

              {isAdminPreview && (
                <Link
                  href="/admin/archive"
                  className="font-type text-[0.7rem] uppercase text-paper-dim hover:text-paper underline"
                >
                  Manage Archive →
                </Link>
              )}
            </div>

            {readerAuth.authenticated && readerAuth.user && (
              <div className="bg-ink-2 border border-rule rounded-[6px] px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs font-type">
                <div className="flex flex-wrap items-center gap-2 text-paper-dim">
                  <span>
                    Signed in as <strong className="text-text">{readerAuth.user.name}</strong> ({readerAuth.user.email})
                  </span>
                  <span className="px-2 py-0.5 rounded bg-ink border border-rule uppercase text-[0.64rem] text-emerald-300">
                    {String(readerAuth.user.tier || 'free_user').replace(/_/g, ' ')}
                  </span>
                  {readerAuth.user.dailyLimit != null && (
                    <span className="text-text-dim">
                      · {readerAuth.user.remainingToday} / {readerAuth.user.dailyLimit} free questions left today
                    </span>
                  )}
                </div>
                {!readerAuth.user.isAdmin && (
                  <button
                    type="button"
                    onClick={handleReaderLogout}
                    className="text-text-dim hover:text-stamp uppercase text-[0.68rem] cursor-pointer"
                  >
                    Sign Out
                  </button>
                )}
              </div>
            )}

            {researchMode === 'ask_fred' ? (
              readerAuth.loading ? (
                <div className="bg-ink-2 border border-rule rounded-[6px] p-10 text-center font-type text-xs text-text-dim">
                  Checking archive account…
                </div>
              ) : recoveryToken || (readerAuth.requireAccount && !readerAuth.authenticated) || expiredLinkNotice ? (
                <ReaderAuthGate
                  recoveryToken={recoveryToken}
                  expiredLinkNotice={expiredLinkNotice}
                  onClearExpiredNotice={() => setExpiredLinkNotice(null)}
                  onClearRecovery={({ expired, message } = {}) => {
                    setRecoveryToken(null);
                    if (expired) {
                      setExpiredLinkNotice(
                        message ||
                          'This password reset link has expired or has already been used. Request a fresh link below.'
                      );
                    }
                  }}
                  onAuthenticated={() => {
                    setExpiredLinkNotice(null);
                    setRecoveryToken(null);
                    loadReaderSession();
                  }}
                />
              ) : (
                <AskFredChat
                  onSwitchToSearch={() => selectResearchMode('search_box')}
                  onQuotaUpdated={(quota) => {
                    setReaderAuth((prev) =>
                      prev.user
                        ? { ...prev, user: { ...prev.user, ...quota } }
                        : prev
                    );
                  }}
                />
              )
            ) : (
              <SearchTheBoxPanel />
            )}
          </div>
        ) : (
          /* PRE-RELEASE STATIC PREVIEW (Preserved while ASK_FRED_PUBLIC_PREVIEW_ENABLED=false) */
          <div className="space-y-6">
            <div>
              <p className="font-type text-[0.72rem] tracking-[0.18em] text-paper-dim uppercase mb-3">
                // Select a Sample Research Query to Inspect the Record:
              </p>
              <div className="flex flex-wrap gap-2.5" role="tablist" aria-label="Sample archive questions">
                {SAMPLE_INTERROGATIONS.map((item) => {
                  const isSelected = activeId === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => handleSelectSample(item)}
                      aria-pressed={isSelected}
                      className={`font-type text-[0.76rem] tracking-[0.06em] text-left px-4 py-2.5 rounded-[4px] border transition-all duration-150 cursor-pointer ${
                        isSelected
                          ? 'bg-stamp border-stamp text-white shadow-[0_6px_20px_-6px_#c8372d99]'
                          : 'bg-ink-2 border-rule text-paper-dim hover:border-paper-dim hover:text-text'
                      }`}
                    >
                      <span className="mr-1.5 opacity-80">›</span>
                      {item.question}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="bg-ink-2 rounded-[6px] border border-rule shadow-[0_25px_60px_-15px_#000e] overflow-hidden flex flex-col">
              <div className="bg-[#0d0b0a] px-5 py-3 border-b border-rule flex items-center justify-between flex-wrap gap-2">
                <div className="flex items-center gap-2.5 font-type text-[0.68rem] tracking-[0.18em] text-text-dim uppercase">
                  <span className="inline-block w-2 h-2 rounded-full bg-stamp animate-pulse"></span>
                  <span>ASK FRED ARCHIVE · PRE-RELEASE SAMPLE</span>
                </div>
                <span className="font-type text-[0.65rem] tracking-[0.14em] text-paper-dim uppercase">
                  PRIVATE BETA IN PROGRESS
                </span>
              </div>

              <div className="p-6 sm:p-8 space-y-6">
                {sampleMessages.map((msg, idx) => (
                  <div key={idx} className={`flex ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}>
                    <div
                      className={`max-w-[92%] sm:max-w-[85%] p-5 rounded-[4px] ${
                        msg.role === 'user'
                          ? 'bg-stamp text-white font-display font-bold text-[0.98rem]'
                          : 'bg-ink text-text font-type text-[0.86rem] leading-[1.75] border border-rule'
                      }`}
                    >
                      <div
                        className={`text-[0.65rem] tracking-[0.18em] uppercase mb-1.5 ${
                          msg.role === 'user' ? 'text-white/80 font-type font-normal' : 'text-stamp'
                        }`}
                      >
                        {msg.role === 'user' ? 'RESEARCH QUERY ›' : 'ARCHIVAL SAMPLE ›'}
                      </div>
                      <p className="whitespace-pre-line">{msg.content}</p>

                      {msg.citations?.length > 0 && (
                        <div className="mt-5 pt-4 border-t border-rule/80">
                          <span className="block text-[0.68rem] tracking-[0.16em] text-paper-dim uppercase mb-2.5">
                            Verified Source Documents Cited:
                          </span>
                          <div className="flex flex-col sm:flex-row flex-wrap gap-2">
                            {msg.citations.map((cite) => (
                              <Link
                                key={cite.docId}
                                href={`/documents/${cite.docId}`}
                                className="inline-flex items-center gap-2 bg-ink-2 border border-rule hover:border-stamp text-paper px-3 py-1.5 rounded-[3px] text-[0.74rem] transition-colors"
                              >
                                <span className="text-stamp">■</span>
                                <span>{cite.label}</span>
                                <span className="text-stamp ml-1">→</span>
                              </Link>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                ))}
              </div>

              <div className="p-6 sm:p-8 bg-[#0d0b0a] border-t border-rule">
                <div className="flex flex-col md:flex-row items-start md:items-center justify-between gap-6">
                  <div>
                    <span className="font-type text-[0.7rem] tracking-[0.18em] text-stamp uppercase block mb-1">
                      // ARCHIVE STATUS: DIGITIZING &amp; VERIFYING RECORDS //
                    </span>
                    <p className="font-display font-bold text-text text-base sm:text-lg leading-snug">
                      Full AI Research &amp; Search the Box Launching Soon — Enter your email below for early access when the archive opens
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={scrollToSignup}
                    className="btn btn-primary shrink-0 w-full md:w-auto cursor-pointer"
                  >
                    Get Early Access →
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}
      </main>
    </>
  );
}
