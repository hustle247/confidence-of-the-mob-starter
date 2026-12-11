import { useState } from 'react';
import Link from 'next/link';
import Seo from '../components/Seo';
import { PAGE_META } from '../lib/seo';
import NewsletterGateForm from '../components/podcast/NewsletterGateForm';

export default function Newsletter() {
  const [subscribed, setSubscribed] = useState(false);

  const handleSuccess = () => {
    setSubscribed(true);
    if (typeof window !== 'undefined') {
      localStorage.setItem('cotm_podcast_subscribed', 'true');
    }
  };

  return (
    <main className="min-h-[calc(100vh-16rem)] flex items-center justify-center px-4 sm:px-6 py-16 md:py-24">
      <Seo meta={PAGE_META['/newsletter']} />

      <div className="w-full max-w-xl">
        <div className="bg-ink-2 border border-rule rounded-[6px] p-8 sm:p-12 shadow-[0_30px_60px_-20px_#000c]">
          <div className="text-center">
            <span className="stamp mb-6 inline-block text-[0.78rem]">
              Declassified Dispatch · Insider List
            </span>
            <h1 className="font-display font-black text-[clamp(2rem,4.5vw,2.85rem)] leading-[1.08] tracking-[-0.015em] text-text mb-4">
              Get the Unredacted Dossier
            </h1>
            <p className="text-text-dim text-[1.05rem] leading-relaxed max-w-md mx-auto">
              Enter your email to receive a bonus declassified case file that didn&apos;t make the final cut of the book, plus alerts when new evidence, podcast episodes, and events drop.
            </p>
          </div>

          {!subscribed ? (
            <NewsletterGateForm
              episodeId="dedicated_newsletter_page"
              signupCTA="Unlock the File"
              sourcePage="/newsletter"
              signupContext="newsletter_page"
              campaign="newsletter_signup"
              onSuccess={handleSuccess}
            />
          ) : (
            <div className="mt-8 p-6 bg-stone-800/80 border border-stone-700/50 rounded-xl text-center shadow-inner">
              <svg
                className="w-12 h-12 text-accent-red mx-auto mb-4"
                fill="none"
                stroke="currentColor"
                viewBox="0 0 24 24"
                aria-hidden="true"
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth="2"
                  d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z"
                />
              </svg>
              <h2 className="text-xl font-bold text-white mb-2 font-mono-file tracking-wider">
                SUCCESSFUL TRANSMISSION
              </h2>
              <p className="text-stone-300 text-base max-w-sm mx-auto mb-6">
                Your email has been securely logged into the archives. You are now on the insider list — and your podcast preview is unlocked.
              </p>
              <div className="flex flex-wrap items-center justify-center gap-4 font-type text-[0.78rem] tracking-[0.12em] uppercase">
                <Link href="/podcast" className="text-stamp hover:underline font-bold">
                  Listen to Episode 1 Preview →
                </Link>
                <Link href="/documents" className="text-paper-dim hover:text-text hover:underline">
                  Explore Case Files →
                </Link>
              </div>
            </div>
          )}
        </div>
      </div>
    </main>
  );
}
