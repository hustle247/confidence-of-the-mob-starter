import { useState, useRef, useEffect } from 'react';
import { trackOutboundRetailerClick } from '../lib/analytics';
import Link from 'next/link';
import Image from 'next/image';
import Seo from "../components/Seo";
import { PAGE_META } from "../lib/seo";
import { CHRISTMAS_SPECIAL_ACTIVE, KINDLE_EBOOK_URL, isChristmasSpecialActive } from "../lib/promos";

export default function Home() {
  const [orderMenuOpen, setOrderMenuOpen] = useState(false);
  const [holidayActive, setHolidayActive] = useState(CHRISTMAS_SPECIAL_ACTIVE);
  const dropdownRef = useRef(null);

  useEffect(() => {
    setHolidayActive(isChristmasSpecialActive());
  }, []);

  useEffect(() => {
    const handleClickOutside = (e) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target)) {
        setOrderMenuOpen(false);
      }
    };
    const handleKeyDown = (e) => {
      if (e.key === 'Escape') {
        setOrderMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, []);

  return (
    <>
      <Seo meta={PAGE_META["/"]} />

      <main>
        {/* ---------- Top recognition / Holiday Editions bar ---------- */}
        {holidayActive ? (
          <Link
            href="/buy-book"
            className="block bg-stamp hover:bg-stamp-hover text-white border-b border-red-900/50 py-2.5 transition-colors"
          >
            <div className="max-w-[1100px] mx-auto px-6 flex items-center justify-center gap-x-3 gap-y-1 flex-wrap text-center font-type text-[0.72rem] tracking-[0.14em] uppercase">
              <span className="font-bold">■ SIGNED HOLIDAY EDITIONS</span>
              <span className="opacity-80 hidden sm:inline">·</span>
              <span>From $16.99 · Signed by Eddy · Bookmark &amp; Sticker Included</span>
              <span className="opacity-80 hidden sm:inline">·</span>
              <span className="font-bold underline underline-offset-4">Order by Dec 18 (U.S. Priority Mail) →</span>
            </div>
          </Link>
        ) : (
          <div className="bg-ink-2 border-b border-rule py-2.5">
            <div className="max-w-[1100px] mx-auto px-6 flex items-center justify-center gap-x-3 gap-y-1 flex-wrap text-center font-type text-[0.72rem] tracking-[0.14em] uppercase">
              <span className="text-stamp font-bold">■ AS SEEN ON WGN-TV</span>
              <span className="text-paper">Backstory with Larry Potash</span>
              <span className="text-rule hidden sm:inline">·</span>
              <a href="#wgn-backstory" className="text-text-dim hover:text-stamp underline underline-offset-4 transition-colors">
                Watch the full segment ↓
              </a>
            </div>
          </div>
        )}

        {/* ---------- hero ---------- */}
        <section className="relative pt-[60px] md:pt-[76px] pb-[72px]">
          <div className="max-w-[1100px] mx-auto px-6 grid grid-cols-1 md:grid-cols-[1.15fr_0.85fr] gap-[56px] items-center">
            <div>
              <span className="stamp mb-[26px] text-[1rem]">Declassified · Case №59-041</span>
              <h1 className="font-display font-black text-[clamp(2.3rem,5.2vw,3.9rem)] leading-[1.04] tracking-[-0.015em] text-balance">
                I thought my grandfather was just an accountant. <span className="text-paper-dim">Then I opened The Box.</span>
              </h1>
              <p className="text-[1.15rem] text-text-dim my-[22px] mb-[8px] max-w-[34em]">
                A Florida orange crate in my mother's attic held <strong className="text-text font-semibold">secret files, wiretap logs, and evidence</strong> that Fred Pastore — the IRS agent who took down the Boston Mafia — became a target of the White House. And then went to work for the other side.
              </p>
              <div className="flex gap-[14px] mt-[34px] flex-wrap items-center">
                {holidayActive && (
                  <Link href="/buy-book" className="btn btn-primary inline-flex items-center gap-2 shadow-lg">
                    <span>Shop Signed Holiday Editions</span>
                  </Link>
                )}

                <div className="relative" ref={dropdownRef}>
                  <button
                    type="button"
                    onClick={() => setOrderMenuOpen((prev) => !prev)}
                    aria-expanded={orderMenuOpen}
                    aria-haspopup="menu"
                    className={`btn ${holidayActive ? 'btn-ghost' : 'btn-primary'} inline-flex items-center gap-2 cursor-pointer`}
                  >
                    <span>{holidayActive ? 'Amazon & Retailers' : 'Order the Book'}</span>
                    <svg
                      className={`w-4 h-4 transition-transform duration-150 ${orderMenuOpen ? 'rotate-180' : ''}`}
                      fill="none"
                      stroke="currentColor"
                      viewBox="0 0 24 24"
                    >
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.5" d="M19 9l-7 7-7-7" />
                    </svg>
                  </button>

                  {orderMenuOpen && (
                    <div
                      role="menu"
                      className="absolute left-0 mt-2 w-64 bg-ink-2 border border-rule rounded-[4px] shadow-[0_20px_40px_-10px_#000e] z-40 overflow-hidden divide-y divide-rule"
                    >
                      <a
                        role="menuitem"
                        href="https://www.amazon.com/dp/B0GSF9DZC7?ref=cotmweb"
                        target="_blank"
                        rel="noopener noreferrer"
                        onClick={() => {
                          trackOutboundRetailerClick({
                            retailer: 'Amazon',
                            format: 'paperback',
                            value: 16.99,
                            group: 'major',
                            sourcePage: '/',
                            sku: 'cotm-amazon',
                          });
                          setOrderMenuOpen(false);
                        }}
                        className="flex items-center justify-between px-4 py-3.5 text-left hover:bg-ink transition-colors group"
                      >
                        <div>
                          <span className="font-display font-bold text-[0.9rem] text-text group-hover:text-stamp block uppercase tracking-[0.04em]">
                            Via Amazon
                          </span>
                          <span className="font-type text-[0.68rem] text-text-dim tracking-[0.1em] uppercase">
                            Paperback · Hardcover
                          </span>
                        </div>
                        <span className="text-stamp font-type text-sm group-hover:translate-x-0.5 transition-transform">→</span>
                      </a>

                      <a
                        role="menuitem"
                        href={KINDLE_EBOOK_URL}
                        target="_blank"
                        rel="noopener noreferrer"
                        onClick={() => {
                          trackOutboundRetailerClick({
                            retailer: 'Amazon Kindle',
                            format: 'ebook',
                            value: 9.99,
                            group: 'ebook',
                            sourcePage: '/',
                            sku: 'cotm-kindle',
                          });
                          setOrderMenuOpen(false);
                        }}
                        className="flex items-center justify-between px-4 py-3.5 text-left hover:bg-ink transition-colors group"
                      >
                        <div>
                          <span className="font-display font-bold text-[0.9rem] text-text group-hover:text-stamp block uppercase tracking-[0.04em]">
                            Kindle eBook
                          </span>
                          <span className="font-type text-[0.68rem] text-text-dim tracking-[0.1em] uppercase">
                            Instant Worldwide Delivery
                          </span>
                        </div>
                        <span className="text-stamp font-type text-sm group-hover:translate-x-0.5 transition-transform">→</span>
                      </a>

                      <a
                        role="menuitem"
                        href="https://bookshop.org/beta-search?bkshp-astro=t&keywords=9798995080404+"
                        target="_blank"
                        rel="noopener noreferrer"
                        onClick={() => {
                          trackOutboundRetailerClick({
                            retailer: 'Bookshop.org',
                            format: 'paperback',
                            value: 16.99,
                            group: 'indie',
                            sourcePage: '/',
                            sku: 'cotm-bookshop',
                          });
                          setOrderMenuOpen(false);
                        }}
                        className="flex items-center justify-between px-4 py-3.5 text-left hover:bg-ink transition-colors group"
                      >
                        <div>
                          <span className="font-display font-bold text-[0.9rem] text-text group-hover:text-stamp block uppercase tracking-[0.04em]">
                            Via Independent Bookstore
                          </span>
                          <span className="font-type text-[0.68rem] text-text-dim tracking-[0.1em] uppercase">
                            Bookshop.org · Supports Local Shops
                          </span>
                        </div>
                        <span className="text-stamp font-type text-sm group-hover:translate-x-0.5 transition-transform">→</span>
                      </a>
                    </div>
                  )}
                </div>

                {!holidayActive && (
                  <Link href="/buy-book" className="btn btn-ghost">
                    Autographed Copies
                  </Link>
                )}

                {holidayActive ? (
                  <div className="w-full mt-1 bg-ink-2/90 border border-rule rounded-[4px] px-4 py-2.5 font-type text-[0.73rem] tracking-[0.08em] text-paper-dim leading-relaxed">
                    From $16.99 · signed by Eddy · bookmark &amp; sticker included.{' '}
                    <span className="text-text">Ships via U.S. Priority Mail (U.S. &amp; Puerto Rico) — order by Dec 18 for U.S. Christmas delivery.</span>
                  </div>
                ) : (
                  <span className="font-type text-[0.75rem] text-text-dim w-full tracking-[0.08em]">Paperback · Hardcover · Kindle · Signed Author Editions Available</span>
                )}
              </div>
            </div>
            
            <div className="relative justify-self-center flex flex-col items-center">
              <div className="bg-ink-2 border border-rule p-[26px_26px_18px] rounded-[4px] shadow-[0_30px_60px_-20px_#000c] rotate-[1.2deg]">
                <Image 
                  src="/images/book_no_bg.webp" 
                  alt="Confidence of The Mob book cover" 
                  width={280} 
                  height={420} 
                  className="w-[280px] rounded-[2px]"
                />
                <div className="font-type text-[0.72rem] text-text-dim text-center mt-[14px] tracking-[0.15em]">
                  EXHIBIT A · <em className="text-stamp not-italic">ENTERED INTO EVIDENCE</em>
                </div>
              </div>
              <a
                href="#wgn-backstory"
                className="mt-6 inline-flex items-center gap-2.5 bg-ink-2 border border-rule hover:border-stamp rounded-[4px] px-4 py-2.5 shadow-[0_12px_28px_-10px_#000c] transition-colors group max-w-[334px]"
              >
                <span className="inline-block w-2 h-2 rounded-full bg-stamp shrink-0" aria-hidden="true"></span>
                <span className="font-type text-[0.72rem] leading-snug tracking-[0.1em] uppercase text-paper-dim group-hover:text-text transition-colors text-center">
                  The Book Featured on <strong className="text-paper font-bold">Backstory with Larry Potash</strong> <span className="text-stamp">↓</span>
                </span>
              </a>
            </div>
          </div>
        </section>

        {/* ---------- featured-on strip ---------- */}
        <section className="border-y border-rule py-[18px] mt-[70px]">
          <div className="max-w-[1100px] mx-auto px-6 flex gap-[12px_40px] items-center justify-center flex-wrap">
            <span className="font-type text-[0.72rem] tracking-[0.2em] text-text-dim uppercase">As featured on</span>
            <b className="font-display font-bold text-[0.95rem] text-paper-dim tracking-[0.03em]">WGN Chicago</b>
            <b className="font-display font-bold text-[0.95rem] text-paper-dim tracking-[0.03em]">True Crime Conversations</b>
            <b className="font-display font-bold text-[0.95rem] text-paper-dim tracking-[0.03em]">Gangland Wire</b>
            <b className="font-display font-bold text-[0.95rem] text-paper-dim tracking-[0.03em]">Woburn Daily Times</b>
            <b className="font-display font-bold text-[0.95rem] text-paper-dim tracking-[0.03em]">Barnes &amp; Noble Nationwide</b>
          </div>
        </section>

        {/* ---------- Featured Podcast Praise ---------- */}
        <section className="bg-ink-2 border-b border-rule py-[52px] md:py-[60px]">
          <div className="max-w-[880px] mx-auto px-6 text-center">
            <p className="font-type text-[0.72rem] tracking-[0.2em] text-stamp uppercase mb-4">
              ■ PRESS &amp; PODCAST PRAISE
            </p>
            <blockquote className="font-display font-black text-[clamp(1.65rem,3.6vw,2.55rem)] leading-[1.15] tracking-[-0.015em] text-text mb-5">
              &ldquo;This should be a <span className="text-paper-dim">12 part HBO Series!</span>&rdquo;
            </blockquote>
            <cite className="font-type text-[0.78rem] tracking-[0.16em] text-paper-dim not-italic uppercase block mb-6">
              — Gemma Bath, host of True Crime Conversations Podcast
            </cite>
            <a
              href="https://www.youtube.com/watch?v=Fv5McS4IXz0"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-2.5 bg-ink border border-rule hover:border-stamp rounded-[4px] px-5 py-2.5 font-type text-[0.76rem] tracking-[0.14em] uppercase text-paper hover:text-text shadow-[0_12px_28px_-10px_#000c] transition-colors group"
            >
              <svg className="w-4 h-4 text-stamp shrink-0" fill="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                <path d="M23.498 6.186a3.016 3.016 0 00-2.122-2.136C19.505 3.545 12 3.545 12 3.545s-7.505 0-9.377.505A3.017 3.017 0 00.502 6.186C0 8.07 0 12 0 12s0 3.93.502 5.814a3.016 3.016 0 002.122 2.136c1.871.505 9.376.505 9.376.505s7.505 0 9.377-.505a3.015 3.015 0 002.122-2.136C24 15.93 24 12 24 12s0-3.93-.502-5.814zM9.545 15.568V8.432L15.818 12l-6.273 3.568z" />
              </svg>
              <span>Watch the Interview on YouTube</span>
              <span className="text-stamp group-hover:translate-x-0.5 transition-transform">→</span>
            </a>
          </div>
        </section>

        {/* ---------- WGN Backstory Segment ---------- */}
        <section id="wgn-backstory" className="scroll-mt-20 py-[84px] border-b border-rule bg-ink">
          <div className="max-w-[1100px] mx-auto px-6">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 items-center">
              <div className="lg:col-span-5 order-2 lg:order-1">
                <span className="stamp mb-4 inline-block text-[0.78rem]">As Seen on TV · WGN-TV</span>
                <h2 className="font-display font-black text-[clamp(1.75rem,3.4vw,2.5rem)] leading-[1.12] my-[14px] mb-[16px] tracking-[-0.01em]">
                  As Seen on <span className="text-paper-dim">Backstory with Larry Potash</span>
                </h2>
                <p className="text-text-dim text-[1.05rem] leading-relaxed mb-6">
                  Watch the full WGN Chicago broadcast segment from <em>Backstory with Larry Potash</em>, featuring the true story of IRS Agent Fred Pastore and <em>Confidence of The Mob</em>.
                </p>

                <div className="bg-ink-2 border border-rule rounded-[6px] p-5 shadow-[0_10px_30px_-10px_#000a]">
                  <div className="flex items-center gap-2 font-type text-[0.72rem] tracking-[0.16em] text-stamp uppercase mb-2">
                    <span className="inline-block w-2 h-2 rounded-full bg-stamp"></span>
                    <span>Now Streaming · WGN-TV Chicago</span>
                  </div>
                  <p className="text-paper text-[0.95rem] leading-snug font-medium mb-3">
                    Our featured segment on <strong className="text-white">Backstory with Larry Potash</strong> is now live to watch in full.
                  </p>
                  <p className="border-t border-rule/70 pt-3 font-type text-[0.82rem] text-text-dim leading-relaxed">
                    <span className="text-stamp font-bold mr-1.5">▶ FULL SEGMENT</span>
                    Originally aired November 22, 2026 on WGN Channel 9 Chicago.
                  </p>
                </div>
              </div>

              <div className="lg:col-span-7 order-1 lg:order-2">
                <div className="relative aspect-video rounded-[6px] overflow-hidden border border-rule shadow-[0_25px_60px_-15px_#000e] bg-ink-2">
                  <iframe
                    className="absolute inset-0 w-full h-full"
                    src="https://www.youtube.com/embed/uR5W4bNnfvo?si=EWKHaFNdsiICih2x"
                    title="WGN Backstory with Larry Potash - Confidence of The Mob Full Segment"
                    allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
                    referrerPolicy="strict-origin-when-cross-origin"
                    allowFullScreen
                    loading="lazy"
                  ></iframe>
                </div>
                <div className="font-type text-[0.72rem] text-text-dim text-center mt-3 tracking-[0.14em] uppercase">
                  EXHIBIT B · <em className="text-stamp not-italic">WGN-TV BACKSTORY WITH LARRY POTASH</em> · FULL SEGMENT
                </div>
                <div className="text-center mt-3">
                  <Link href="/buy-book" className="font-display font-bold text-[0.95rem] text-paper hover:text-stamp transition-colors inline-block">
                    Watch the segment, then read the full story behind the files — <span className="text-stamp underline underline-offset-4">Order the book now →</span>
                  </Link>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* ---------- evidence / documents section ---------- */}
        <section className="py-[84px] max-w-[1100px] mx-auto px-6">
          <p className="eyebrow">The evidence</p>
          <h2 className="font-display font-black text-[clamp(1.7rem,3.4vw,2.5rem)] leading-[1.1] my-[18px] mb-[14px] tracking-[-0.01em]">
            The story is in the book. The proof is in the files.
          </h2>
          <p className="text-text-dim max-w-[38em] text-[1.05rem]">
            Wiretap logs, IRS memoranda, and a telegram sent to President Kennedy — documents that sat unread for seventy years. Open the folders.
          </p>
          
          <div className="grid grid-cols-1 md:grid-cols-3 gap-[22px] mt-[44px]">
            <article className="folder" data-tab="File 01 · 1959">
              <h3 className="font-display font-bold text-[1.15rem] mb-[8px]">The Goldfine Memorandum</h3>
              <p className="text-[0.92rem] leading-[1.55] text-[#4d4433] flex-1">
                Fred's formal objection to releasing Bernard Goldfine's records — the document that put him in the White House's crosshairs.
              </p>
              <Link href="/documents" className="font-type text-[0.78rem] text-stamp tracking-[0.1em] inline-block mt-[14px] uppercase hover:underline">
                Open file →
              </Link>
            </article>
            <article className="folder" data-tab="File 02 · 1961">
              <h3 className="font-display font-bold text-[1.15rem] mb-[8px]">The Telegram to JFK</h3>
              <p className="text-[0.92rem] leading-[1.55] text-[#4d4433] flex-1">
                April 13, 1961: a career agent wires the President and the Attorney General directly. The acknowledgment came from Kenneth O'Donnell. The answer never came.
              </p>
              <Link href="/documents" className="font-type text-[0.78rem] text-stamp tracking-[0.1em] inline-block mt-[14px] uppercase hover:underline">
                Open file →
              </Link>
            </article>
            <article className="folder" data-tab="File 03 · The Box">
              <h3 className="font-display font-bold text-[1.15rem] mb-[8px]">The Wiretap Logs</h3>
              <p className="text-[0.92rem] leading-[1.55] text-[#4d4433] flex-1">
                Surveillance notes from the streets of Boston's North End — the racket-busting casework that earned Fred the name "the Eliot Ness of Boston."
              </p>
              <Link href="/documents" className="font-type text-[0.78rem] text-stamp tracking-[0.1em] inline-block mt-[14px] uppercase hover:underline">
                Open file →
              </Link>
            </article>
          </div>
        </section>

        {/* ---------- Podcast / Audio Tapes (EXHIBIT C) ---------- */}
        <section className="bg-ink-2 border-t border-rule py-[84px]">
          <div className="max-w-[1100px] mx-auto px-6 grid grid-cols-1 md:grid-cols-2 gap-[56px] items-center">
            <div>
              <span className="stamp mb-[18px] text-[0.78rem]">EXHIBIT C · THE AUDIO TAPES</span>
              <h2 className="font-display font-black text-[clamp(1.7rem,3.4vw,2.5rem)] leading-[1.1] my-[14px] mb-[14px] tracking-[-0.01em]">
                Hear the investigation come to life.
              </h2>
              <p className="text-text-dim max-w-[38em] text-[1.05rem] mb-[22px]">
                Produced with <strong className="text-text font-semibold">Crawlspace Media</strong>, the companion narrative documentary podcast unpacks Fred Pastore&apos;s declassified files through real archival recordings and family interviews.
              </p>
              <div className="mt-[28px]">
                <Link href="/podcast" className="btn btn-primary">
                  Unlock the First 9 Minutes of Episode 1 (&lsquo;The Box&rsquo;) →
                </Link>
              </div>
            </div>

            <div className="bg-ink border border-rule rounded-[6px] p-[28px] shadow-[0_20px_40px_-20px_#000a] relative">
              <div className="flex items-center justify-between font-type text-[0.68rem] tracking-[0.18em] text-stamp uppercase border-b border-rule pb-[12px] mb-[18px]">
                <span>TAPE EXCERPT · EPISODE 01 (&ldquo;THE BOX&rdquo;)</span>
                <span className="text-text-dim">09:14 PREVIEW</span>
              </div>
              <blockquote className="font-body italic text-[1.15rem] leading-[1.55] text-text border-l-2 border-stamp pl-[16px] my-[16px]">
                &ldquo;We had to keep the shades drawn. We couldn&apos;t leave the yard. Come to find out later — we were being watched. We were being followed.&rdquo;
              </blockquote>
              <cite className="font-type text-[0.72rem] tracking-[0.16em] text-paper-dim not-italic uppercase block mt-[12px]">
                — Sharman Pastore · Fred&apos;s Daughter
              </cite>
            </div>
          </div>
        </section>

        {/* ---------- Ask Fred ---------- */}
        <section className="bg-ink-2 border-y border-rule py-[84px]">
          <div className="max-w-[1100px] mx-auto px-6 grid grid-cols-1 md:grid-cols-2 gap-[56px] items-center">
            <div>
              <p className="eyebrow">Interrogate the archive</p>
              <h2 className="font-display font-black text-[clamp(1.7rem,3.4vw,2.5rem)] leading-[1.1] my-[18px] mb-[14px] tracking-[-0.01em]">
                Ask Fred.
              </h2>
              <p className="text-text-dim max-w-[38em] text-[1.05rem]">
                An AI trained on the case files, the book, and the archival record. Explore sample interrogations and verified document citations right now — or request early access credentials for the full terminal launch.
              </p>
              <div className="mt-[34px]">
                <Link href="/ask-fred" className="btn btn-primary">
                  Preview Sample Interrogations →
                </Link>
              </div>
            </div>
            
            <div className="bg-ink border border-rule rounded-[6px] font-type text-[0.85rem] overflow-hidden shadow-[0_20px_40px_-20px_#000a]" role="img" aria-label="Example conversation with the Ask Fred AI">
              <div className="bg-[#0d0b0a] p-[10px_16px] text-[0.68rem] tracking-[0.18em] text-text-dim border-b border-rule">
                ASK FRED · SAMPLE ARCHIVE INTERROGATION
              </div>
              <div className="p-[22px] flex flex-col gap-[16px]">
                <p className="text-paper-dim before:content-['YOU_›_'] before:text-text-dim">
                  Why did Fred leave the IRS in 1959?
                </p>
                <p className="text-text border-l-2 border-stamp pl-[14px] leading-[1.7] before:content-['FRED\'S_FILES_›_'] before:text-stamp before:block before:mb-[4px] before:text-[0.7rem]">
                  The paper trail points to April 1959. His memorandum to Regional Commissioner Bacon objected to releasing Goldfine&apos;s records — and the pressure that followed came from above his pay grade. Want to see the memo itself?
                  <span className="inline-block w-[8px] h-[14px] bg-stamp animate-pulse align-[-2px] ml-[2px]"></span>
                </p>
              </div>
            </div>
          </div>
        </section>

        {/* ---------- testimonial / reader verdicts ---------- */}
        <section className="text-center py-[84px] max-w-[1100px] mx-auto px-6">
          <p className="eyebrow justify-center">Reader verdicts</p>
          <div className="mt-[22px] mb-[36px]">
            <span className="inline-block font-type text-[0.78rem] tracking-[0.14em] uppercase text-paper bg-ink-2 border border-rule px-4 py-2 rounded-[4px]">
              ★ 4.9/5 Average Reader Rating · Amazon &amp; Goodreads
            </span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-[22px] text-left">
            <article className="bg-ink-2 border border-rule rounded-[6px] p-[28px] flex flex-col justify-between shadow-[0_20px_40px_-20px_#000a]">
              <div>
                <div className="flex items-center justify-between font-type text-[0.68rem] tracking-[0.16em] text-stamp uppercase border-b border-rule pb-[10px] mb-[18px]">
                  <span>VERDICT 01 · VERIFIED</span>
                  <span>★★★★★</span>
                </div>
                <blockquote className="font-body italic font-normal text-[1.08rem] leading-[1.55] text-text mb-[20px]">
                  &ldquo;I don&apos;t know how you did it, but somehow you made being an IRS agent sound <mark className="bg-transparent text-stamp italic">pretty f*cking cool</mark>.&rdquo;
                </blockquote>
              </div>
              <cite className="font-type text-[0.72rem] tracking-[0.18em] text-text-dim not-italic uppercase block pt-[12px] border-t border-rule/60">
                — CG27 · Verified reader
              </cite>
            </article>

            <article className="bg-ink-2 border border-rule rounded-[6px] p-[28px] flex flex-col justify-between shadow-[0_20px_40px_-20px_#000a]">
              <div>
                <div className="flex items-center justify-between font-type text-[0.68rem] tracking-[0.16em] text-stamp uppercase border-b border-rule pb-[10px] mb-[18px]">
                  <span>VERDICT 02 · DOSSIER REVIEW</span>
                  <span>★★★★★</span>
                </div>
                <blockquote className="font-body italic font-normal text-[1.08rem] leading-[1.55] text-text mb-[20px]">
                  &ldquo;Reads like a cross between <span className="text-paper not-italic">The Untouchables</span> and a declassified federal wiretap file. Seeing the actual telegrams and memos from the attic box makes it impossible to put down.&rdquo;
                </blockquote>
              </div>
              <cite className="font-type text-[0.72rem] tracking-[0.18em] text-text-dim not-italic uppercase block pt-[12px] border-t border-rule/60">
                — Verified Reader · Amazon
              </cite>
            </article>

            <article className="bg-ink-2 border border-rule rounded-[6px] p-[28px] flex flex-col justify-between shadow-[0_20px_40px_-20px_#000a]">
              <div>
                <div className="flex items-center justify-between font-type text-[0.68rem] tracking-[0.16em] text-stamp uppercase border-b border-rule pb-[10px] mb-[18px]">
                  <span>VERDICT 03 · DOSSIER REVIEW</span>
                  <span>★★★★★</span>
                </div>
                <blockquote className="font-body italic font-normal text-[1.08rem] leading-[1.55] text-text mb-[20px]">
                  &ldquo;An extraordinary piece of New England true crime history. How the top federal racket-buster in Boston ended up advising the Patriarca crime family is stranger than fiction.&rdquo;
                </blockquote>
              </div>
              <cite className="font-type text-[0.72rem] tracking-[0.18em] text-text-dim not-italic uppercase block pt-[12px] border-t border-rule/60">
                — Verified Reader · Goodreads
              </cite>
            </article>
          </div>
        </section>

        {/* ---------- Behind The Box (Author Micro-Section) ---------- */}
        <section className="border-t border-rule bg-ink-2 py-[84px]">
          <div className="max-w-[1100px] mx-auto px-6">
            <p className="eyebrow">THE ARCHIVIST</p>
            <div className="max-w-[44em] mt-[18px]">
              <h2 className="font-display font-black text-[clamp(1.7rem,3.4vw,2.5rem)] leading-[1.1] mb-[16px] tracking-[-0.01em]">
                Behind The Box
              </h2>
              <p className="text-text-dim text-[1.05rem] leading-[1.7] mb-[26px]">
                When Eddy Inserra opened an old Florida orange crate in his mother&apos;s attic, he uncovered 70-year-old wiretap logs, White House telegrams, and a hidden family history. Years of archival research pieced together the true story of his grandfather, Fred G. Pastore.
              </p>
              <div className="flex flex-wrap gap-6 items-center font-type text-[0.82rem] tracking-[0.12em] uppercase">
                <Link href="/about" className="text-stamp hover:underline font-bold">
                  About Eddy →
                </Link>
                <Link href="/events" className="text-paper-dim hover:text-text hover:underline">
                  Media &amp; Events →
                </Link>
              </div>
            </div>
          </div>
        </section>

      </main>
    </>
  );
}
