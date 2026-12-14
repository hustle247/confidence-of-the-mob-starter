import Head from 'next/head';
import { useState, useEffect, useRef } from 'react';
import Seo from "../components/Seo";
import { PAGE_META } from "../lib/seo";
import { RETAILERS } from "../lib/retailers";
import {
    hasAnalyticsConsent,
    captureAttributionFromUrl,
    getStoredAttribution,
    getActiveExternalId,
    buildStripeClientReferenceId,
    trackBuyPageView,
    trackStripeCheckoutClick,
    trackOutboundRetailerClick,
} from '../lib/analytics';
import {
    CHRISTMAS_SPECIAL_ACTIVE,
    HOLIDAY_SHIPPING_USD,
    KINDLE_EBOOK_URL,
    isChristmasSpecialActive,
} from '../lib/promos';

const RetailerCard = ({ name, note, url, onClick }) => {
    return (
        <a 
            href={url} 
            target="_blank" 
            rel="noopener noreferrer" 
            onClick={onClick}
            className="block bg-ink border border-rule rounded-[4px] p-[22px_20px] transition-all duration-150 hover:border-paper-dim hover:-translate-y-[3px]"
        >
            <b className="font-display font-bold text-[1rem] block mb-[4px]">{name}</b>
            <span className="font-type text-[0.68rem] tracking-[0.12em] text-text-dim uppercase">{note}</span>
        </a>
    );
};

const IndieCard = ({ name, note, url, onClick }) => {
    let location = note;
    let event = null;
    if (note && note.includes('—')) {
        const parts = note.split('—');
        location = parts[0].trim();
        event = parts.slice(1).join('—').trim();
    }

    return (
        <a 
            href={url} 
            target="_blank" 
            rel="noopener noreferrer" 
            onClick={onClick}
            className="block border border-rule rounded-[4px] p-[22px_20px] transition-colors duration-150 hover:border-stamp"
        >
            <b className="font-display font-bold block mb-[4px]">{name}</b>
            <span className="text-[0.85rem] text-text-dim">{location}</span>
            {event && <span className="font-type text-[0.66rem] tracking-[0.12em] text-stamp block mt-[8px] uppercase">{event}</span>}
        </a>
    );
};

export default function BuyBook() {
    const [clientRefId, setClientRefId] = useState('');
    const [holidayActive, setHolidayActive] = useState(CHRISTMAS_SPECIAL_ACTIVE);
    const viewTrackedRef = useRef(false);

    useEffect(() => {
        const active = isChristmasSpecialActive();
        setHolidayActive(active);

        const attribution = captureAttributionFromUrl();
        const refreshClientRef = () => {
            const eid = getActiveExternalId();
            setClientRefId(buildStripeClientReferenceId(eid, getStoredAttribution() || attribution));
        };

        refreshClientRef();

        if (!viewTrackedRef.current && hasAnalyticsConsent()) {
            trackBuyPageView({ holidayActive: active });
            viewTrackedRef.current = true;
        }

        const handleConsentUpdate = (e) => {
            refreshClientRef();
            if (e?.detail?.granted && !viewTrackedRef.current) {
                trackBuyPageView({ holidayActive: active });
                viewTrackedRef.current = true;
            }
        };

        window.addEventListener('cotm:consent', handleConsentUpdate);
        return () => window.removeEventListener('cotm:consent', handleConsentUpdate);
    }, []);

    const clientRefQuery = clientRefId
        ? `?client_reference_id=${encodeURIComponent(clientRefId)}`
        : '';

    const hardcoverStripeUrl = `https://buy.stripe.com/3cI4gyeBpdEAcOCaH4bwk00${clientRefQuery}`;
    const paperbackStripeUrl = `https://buy.stripe.com/aFa7sKfFt58429YdTgbwk01${clientRefQuery}`;
    const christmasHardcoverStripeUrl = `https://buy.stripe.com/5kQ9AScth9okaGu3eCbwk03${clientRefQuery}`;
    const christmasPaperbackStripeUrl = `https://buy.stripe.com/dRm14mal9gQM3e2bL8bwk04${clientRefQuery}`;

    const handleRetailerClick = (name, url = '', group = 'major', formatOverride) => {
        const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '');
        const isHardcover = url.includes('9798995080411');
        const format = formatOverride || (isHardcover ? 'hardcover' : 'paperback');
        const value = format === 'ebook' ? 9.99 : isHardcover ? 34.99 : 16.99;
        let sku = `cotm-${slug}`;
        if (slug === 'amazon') sku = 'cotm-amazon';
        else if (slug === 'amazonkindle') sku = 'cotm-kindle';
        else if (slug.startsWith('bookshop')) sku = 'cotm-bookshop';

        trackOutboundRetailerClick({
            retailer: name,
            format,
            value,
            group,
            sourcePage: '/buy-book',
            sku,
        });
    };

    return (
        <>
            <Seo meta={PAGE_META["/buy-book"]} />
            <main>
                {holidayActive ? (
                    <>
                        {/* Holiday Editions Banner */}
                        <div className="bg-stamp text-white border-b border-red-900/50 py-2.5">
                            <div className="max-w-[1100px] mx-auto px-6 flex items-center justify-center gap-x-3 gap-y-1 flex-wrap text-center font-type text-[0.72rem] tracking-[0.14em] uppercase">
                                <span className="font-bold">■ SIGNED HOLIDAY EDITIONS</span>
                                <span className="opacity-80 hidden sm:inline">·</span>
                                <span>From $16.99 · Signed by Eddy · Bookmark &amp; Sticker Included</span>
                                <span className="opacity-80 hidden sm:inline">·</span>
                                <span className="font-bold underline underline-offset-4">Order by Dec 18 for U.S. Christmas Delivery</span>
                            </div>
                        </div>

                        {/* Above-the-Fold Signed Holiday Editions Hero */}
                        <section className="py-[40px] md:py-[52px] max-w-[1100px] mx-auto px-6">
                            <div className="grid grid-cols-1 lg:grid-cols-[0.72fr_1.28fr] gap-[40px] lg:gap-[48px] items-center">
                                <div className="justify-self-center flex flex-col items-center">
                                    <div className="bg-ink-2 border border-rule p-[16px_16px_14px] rounded-[4px] shadow-[0_30px_60px_-20px_#000c] -rotate-[1deg] max-w-[300px]">
                                        <img
                                            src="/images/eddy_book_signed1.jpeg"
                                            alt="Eddy Inserra hand-signing Confidence of The Mob alongside limited-edition bookmarks and stickers"
                                            width="268"
                                            height="402"
                                            className="w-full aspect-[2/3] object-cover rounded-[2px]"
                                        />
                                        <div className="font-type text-[0.66rem] text-text-dim text-center mt-[12px] tracking-[0.13em]">
                                            EXHIBIT A · <em className="not-italic text-stamp">SIGNED BY EDDY · BOOKMARK &amp; STICKER</em>
                                        </div>
                                    </div>
                                    <div className="mt-5 flex flex-col items-center gap-2 text-center font-type text-[0.72rem] tracking-[0.12em] uppercase">
                                        <a
                                            href="#retailers"
                                            className="text-text-dim hover:text-paper underline underline-offset-4 transition-colors"
                                        >
                                            Outside U.S./Puerto Rico? Shop global retailers ↓
                                        </a>
                                        <a
                                            href={KINDLE_EBOOK_URL}
                                            target="_blank"
                                            rel="noopener noreferrer"
                                            onClick={() => handleRetailerClick('Amazon Kindle', KINDLE_EBOOK_URL, 'ebook', 'ebook')}
                                            className="text-paper-dim hover:text-stamp underline underline-offset-4 transition-colors"
                                        >
                                            Need instant delivery? Get the Kindle eBook →
                                        </a>
                                    </div>
                                </div>

                                <div>
                                    <div className="flex flex-wrap items-center gap-3 mb-4">
                                        <span className="stamp text-[0.8rem]">Signed Holiday Editions</span>
                                        <span className="font-type text-[0.72rem] tracking-[0.14em] uppercase text-paper bg-ink-2 border border-rule px-3 py-1 rounded-[4px]">
                                            U.S. &amp; Puerto Rico · Order by Dec 18
                                        </span>
                                    </div>
                                    <h1 className="font-display font-black text-[clamp(1.95rem,4vw,2.9rem)] leading-[1.06] mb-[12px] tracking-[-0.015em] text-balance">
                                        Shop Signed Holiday Editions.
                                    </h1>
                                    <p className="text-text-dim text-[1rem] leading-relaxed max-w-[40em]">
                                        From $16.99 · signed by Eddy · bookmark &amp; sticker included. Shipped directly from the author&apos;s desk via <strong className="text-text font-semibold">$9.99 U.S. Priority Mail</strong> to the United States and Puerto Rico.
                                    </p>

                                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-[20px] mt-[26px]">
                                        <article className="folder !p-[24px_22px] !mt-[18px] flex flex-col justify-between shadow-[0_24px_50px_-18px_#000e]" data-tab="Holiday Edition · Paperback">
                                            <div>
                                                <span className="absolute top-[16px] right-[16px] font-type text-stamp border-2 border-stamp rounded-[4px] p-[0.12em_0.45em] text-[0.62rem] tracking-[0.12em] rotate-[5deg] uppercase font-bold">
                                                    Free Signature
                                                </span>
                                                <h2 className="font-display font-black text-[1.3rem] leading-tight pr-[118px] mb-[4px]">
                                                    Signed Paperback
                                                </h2>
                                                <div className="flex items-baseline gap-2.5 my-[8px]">
                                                    <span className="font-display font-black text-[2rem] leading-none text-stamp">$16.99</span>
                                                    <span className="font-display font-bold text-[1rem] text-[#7a6d56] line-through">$29.99</span>
                                                    <span className="font-type text-[0.64rem] tracking-[0.1em] text-[#6b5f47] uppercase">USD</span>
                                                </div>
                                                <div className="bg-[#ddd0b2] border border-[#c6b796] rounded-[4px] px-3 py-2 mb-[14px]">
                                                    <p className="font-type text-[0.68rem] tracking-[0.06em] text-[#3a3124] leading-snug">
                                                        <strong>+$9.99 U.S. Priority Mail</strong> · $26.98 before tax
                                                    </p>
                                                </div>
                                                <ul className="list-none mb-[18px] text-[0.84rem] text-[#4d4433] space-y-[5px]">
                                                    <li className="pl-[20px] relative"><span className="absolute left-0 text-stamp font-bold">✓</span> Hand-signed by Eddy Inserra</li>
                                                    <li className="pl-[20px] relative"><span className="absolute left-0 text-stamp font-bold">✓</span> Limited-edition bookmark &amp; sticker</li>
                                                    <li className="pl-[20px] relative"><span className="absolute left-0 text-stamp font-bold">✓</span> Order by Dec 18 for U.S. Christmas delivery</li>
                                                </ul>
                                            </div>
                                            <div>
                                                <a
                                                    className="btn btn-primary w-full shadow-lg"
                                                    href={christmasPaperbackStripeUrl}
                                                    onClick={() =>
                                                        trackStripeCheckoutClick({
                                                            format: 'paperback',
                                                            value: 16.99,
                                                            shipping: HOLIDAY_SHIPPING_USD,
                                                            offer: 'holiday_signed',
                                                            sku: 'cotm-paperback-signed',
                                                        })
                                                    }
                                                >
                                                    Order Signed Paperback
                                                </a>
                                                <p className="font-type text-[0.64rem] tracking-[0.08em] text-[#6b5f47] text-center mt-2 uppercase">
                                                    $26.98 w/ U.S. Priority Mail (before tax)
                                                </p>
                                            </div>
                                        </article>

                                        <article className="folder !p-[24px_22px] !mt-[18px] flex flex-col justify-between shadow-[0_24px_50px_-18px_#000e]" data-tab="Holiday Edition · Hardcover">
                                            <div>
                                                <span className="absolute top-[16px] right-[16px] font-type text-stamp border-2 border-stamp rounded-[4px] p-[0.12em_0.45em] text-[0.62rem] tracking-[0.12em] rotate-[5deg] uppercase font-bold">
                                                    Free Signature
                                                </span>
                                                <h2 className="font-display font-black text-[1.3rem] leading-tight pr-[118px] mb-[4px]">
                                                    Signed Hardcover
                                                </h2>
                                                <div className="flex items-baseline gap-2.5 my-[8px]">
                                                    <span className="font-display font-black text-[2rem] leading-none text-stamp">$34.99</span>
                                                    <span className="font-display font-bold text-[1rem] text-[#7a6d56] line-through">$39.99</span>
                                                    <span className="font-type text-[0.64rem] tracking-[0.1em] text-[#6b5f47] uppercase">USD</span>
                                                </div>
                                                <div className="bg-[#ddd0b2] border border-[#c6b796] rounded-[4px] px-3 py-2 mb-[14px]">
                                                    <p className="font-type text-[0.68rem] tracking-[0.06em] text-[#3a3124] leading-snug">
                                                        <strong>+$9.99 U.S. Priority Mail</strong> · $44.98 before tax
                                                    </p>
                                                </div>
                                                <ul className="list-none mb-[18px] text-[0.84rem] text-[#4d4433] space-y-[5px]">
                                                    <li className="pl-[20px] relative"><span className="absolute left-0 text-stamp font-bold">✓</span> Hand-signed by Eddy Inserra</li>
                                                    <li className="pl-[20px] relative"><span className="absolute left-0 text-stamp font-bold">✓</span> Limited-edition bookmark &amp; sticker</li>
                                                    <li className="pl-[20px] relative"><span className="absolute left-0 text-stamp font-bold">✓</span> Order by Dec 18 for U.S. Christmas delivery</li>
                                                </ul>
                                            </div>
                                            <div>
                                                <a
                                                    className="btn btn-primary w-full shadow-lg"
                                                    href={christmasHardcoverStripeUrl}
                                                    onClick={() =>
                                                        trackStripeCheckoutClick({
                                                            format: 'hardcover',
                                                            value: 34.99,
                                                            shipping: HOLIDAY_SHIPPING_USD,
                                                            offer: 'holiday_signed',
                                                            sku: 'cotm-hardcover-signed',
                                                        })
                                                    }
                                                >
                                                    Order Signed Hardcover
                                                </a>
                                                <p className="font-type text-[0.64rem] tracking-[0.08em] text-[#6b5f47] text-center mt-2 uppercase">
                                                    $44.98 w/ U.S. Priority Mail (before tax)
                                                </p>
                                            </div>
                                        </article>
                                    </div>

                                    <p className="font-type text-[0.68rem] tracking-[0.12em] text-text-dim mt-[16px] uppercase">
                                        Secure Stripe checkout · Direct shipping to United States &amp; Puerto Rico · Order by Dec 18 for U.S. Christmas delivery
                                    </p>
                                </div>
                            </div>
                        </section>
                    </>
                ) : (
                    <>
                        <div className="py-[72px] pb-[64px] max-w-[1100px] mx-auto px-6">
                            <div className="grid grid-cols-1 md:grid-cols-[0.8fr_1.2fr] gap-[60px] items-center">
                                <div className="bg-ink-2 border border-rule p-[24px_24px_16px] rounded-[4px] shadow-[0_30px_60px_-20px_#000c] -rotate-[1.2deg] justify-self-center">
                                    <img 
                                        src="/images/book_no_bg.png" 
                                        alt="Confidence of The Mob book cover" 
                                        width="260" 
                                        height="390"
                                        className="w-[260px] rounded-[2px]"
                                    />
                                    <div className="font-type text-[0.7rem] text-text-dim text-center mt-[12px] tracking-[0.15em]">
                                        EXHIBIT A · <em className="not-italic text-stamp">ENTERED INTO EVIDENCE</em>
                                    </div>
                                </div>
                                <div>
                                    <span className="stamp">All Formats · Worldwide</span>
                                    <h1 className="font-display font-black text-[clamp(2.1rem,4.4vw,3.2rem)] leading-[1.06] my-[20px] mb-[16px] tracking-[-0.015em] text-balance">
                                        Get your copy of the case.
                                    </h1>
                                    <p className="text-text-dim text-[1.1rem] max-w-[34em]">
                                        The definitive account of IRS Agent Fred Pastore's double life — <strong>the "Eliot Ness of Boston"</strong> who busted the rackets, was targeted for it, and went to work for the other side.
                                    </p>
                                    <div className="mt-[28px] mb-[12px]">
                                        <a 
                                            href="https://www.amazon.com/dp/B0GSF9DZC7?ref=cotmweb" 
                                            target="_blank" 
                                            rel="noopener noreferrer" 
                                            className="btn btn-primary"
                                            onClick={() =>
                                                handleRetailerClick('Amazon', 'https://www.amazon.com/dp/B0GSF9DZC7?ref=cotmweb', 'major', 'paperback')
                                            }
                                        >
                                            Order on Amazon
                                        </a>
                                    </div>
                                    <div className="flex gap-[26px] mt-[24px] flex-wrap">
                                        <div className="font-type text-[0.72rem] tracking-[0.12em] text-text-dim uppercase">
                                            <b className="block font-display text-[1rem] text-text tracking-[0.02em] mb-[2px]">Paperback</b>
                                            Amazon &amp; retailers
                                        </div>
                                        <div className="font-type text-[0.72rem] tracking-[0.12em] text-text-dim uppercase">
                                            <b className="block font-display text-[1rem] text-text tracking-[0.02em] mb-[2px]">Hardcover</b>
                                            Amazon &amp; signed
                                        </div>
                                        <div className="font-type text-[0.72rem] tracking-[0.12em] text-text-dim uppercase">
                                            <b className="block font-display text-[1rem] text-text tracking-[0.02em] mb-[2px]">eBook</b>
                                            Kindle &amp; Apple Books
                                        </div>
                                    </div>
                                </div>
                            </div>
                        </div>

                        <section className="py-[70px] max-w-[1100px] mx-auto px-6">
                            <p className="eyebrow">Limited autographed editions</p>
                            <h2 className="font-display font-black text-[clamp(1.6rem,3.2vw,2.3rem)] leading-[1.12] my-[16px] mb-[10px] tracking-[-0.01em]">
                                Signed by the author. Shipped from his desk.
                            </h2>
                            <p className="text-text-dim max-w-[36em] text-[1.02rem]">
                                Fulfilled directly from Eddy Inserra's private inventory — each copy signed by hand and shipped with a limited-edition custom bookmark.
                            </p>
                            
                            <div className="grid grid-cols-1 md:grid-cols-2 gap-[26px] mt-[40px]">
                                <article className="folder" data-tab="Edition 01">
                                    <span className="absolute top-[20px] right-[20px] font-type text-stamp border-2 border-stamp rounded-[4px] p-[0.15em_0.5em] text-[0.68rem] tracking-[0.14em] rotate-[6deg] uppercase">
                                        Signed
                                    </span>
                                    <h3 className="font-display font-black text-[1.5rem] mb-[6px]">Autographed Hardcover</h3>
                                    <div className="font-display font-black text-[2rem] text-stamp my-[10px] mb-[4px]">$39.99</div>
                                    <p className="text-[0.92rem] text-[#4d4433] leading-[1.55]">The collector's format — casebound, signed by Eddy Inserra.</p>
                                    <ul className="list-none my-[16px] mb-[22px] text-[0.88rem] text-[#4d4433] space-y-[6px]">
                                        <li className="pl-[22px] relative"><span className="absolute left-0 text-stamp font-bold">✓</span> Hand-signed by the author</li>
                                        <li className="pl-[22px] relative"><span className="absolute left-0 text-stamp font-bold">✓</span> Limited-edition custom bookmark included</li>
                                        <li className="pl-[22px] relative"><span className="absolute left-0 text-stamp font-bold">✓</span> Ships directly to you</li>
                                    </ul>
                                    <a
                                        className="btn btn-primary w-full"
                                        href={hardcoverStripeUrl}
                                        onClick={() =>
                                            trackStripeCheckoutClick({
                                                format: 'hardcover',
                                                value: 39.99,
                                                offer: 'standard_signed',
                                                sku: 'cotm-hardcover-signed',
                                            })
                                        }
                                    >
                                        Buy the signed hardcover
                                    </a>
                                </article>

                                <article className="folder" data-tab="Edition 02">
                                    <span className="absolute top-[20px] right-[20px] font-type text-stamp border-2 border-stamp rounded-[4px] p-[0.15em_0.5em] text-[0.68rem] tracking-[0.14em] rotate-[6deg] uppercase">
                                        Signed
                                    </span>
                                    <h3 className="font-display font-black text-[1.5rem] mb-[6px]">Autographed Paperback</h3>
                                    <div className="font-display font-black text-[2rem] text-stamp my-[10px] mb-[4px]">$29.99</div>
                                    <p className="text-[0.92rem] text-[#4d4433] leading-[1.55]">The reader's format — same signature, easier on the shelf.</p>
                                    <ul className="list-none my-[16px] mb-[22px] text-[0.88rem] text-[#4d4433] space-y-[6px]">
                                        <li className="pl-[22px] relative"><span className="absolute left-0 text-stamp font-bold">✓</span> Hand-signed by the author</li>
                                        <li className="pl-[22px] relative"><span className="absolute left-0 text-stamp font-bold">✓</span> Limited-edition custom bookmark included</li>
                                        <li className="pl-[22px] relative"><span className="absolute left-0 text-stamp font-bold">✓</span> Ships directly to you</li>
                                    </ul>
                                    <a
                                        className="btn btn-primary w-full"
                                        href={paperbackStripeUrl}
                                        onClick={() =>
                                            trackStripeCheckoutClick({
                                                format: 'paperback',
                                                value: 29.99,
                                                offer: 'standard_signed',
                                                sku: 'cotm-paperback-signed',
                                            })
                                        }
                                    >
                                        Buy the signed paperback
                                    </a>
                                </article>
                            </div>
                            <p className="font-type text-[0.7rem] tracking-[0.14em] text-text-dim text-center mt-[22px] uppercase">
                                Secure checkout via Stripe · Signed copies are limited
                            </p>
                        </section>
                    </>
                )}

                <section id="retailers" className="scroll-mt-20 bg-ink-2 border-y border-rule py-[70px]">
                    <div className="max-w-[1100px] mx-auto px-6">
                        <p className="eyebrow">Major retailers</p>
                        <h2 className="font-display font-black text-[clamp(1.6rem,3.2vw,2.3rem)] leading-[1.12] my-[16px] mb-[10px] tracking-[-0.01em]">
                            Prefer your usual bookstore? It's there too.
                        </h2>
                        <div className="grid grid-cols-2 lg:grid-cols-3 gap-[16px] mt-[36px]">
                            <RetailerCard 
                                name="Amazon" 
                                note="Paperback · Hardcover" 
                                url="https://www.amazon.com/dp/B0GSF9DZC7?ref=cotmweb" 
                                onClick={() => handleRetailerClick('Amazon', 'https://www.amazon.com/dp/B0GSF9DZC7?ref=cotmweb', 'major', 'paperback')}
                            />
                            <RetailerCard 
                                name="Kindle eBook" 
                                note="Instant Worldwide Delivery" 
                                url={KINDLE_EBOOK_URL} 
                                onClick={() => handleRetailerClick('Amazon Kindle', KINDLE_EBOOK_URL, 'ebook', 'ebook')}
                            />
                            {RETAILERS.filter(r => r.group === 'major').map((retailer, i) => (
                                <RetailerCard 
                                    key={i} 
                                    {...retailer} 
                                    onClick={() => handleRetailerClick(retailer.name, retailer.url, 'major')} 
                                />
                            ))}
                        </div>
                    </div>
                </section>

                <section className="py-[70px] max-w-[1100px] mx-auto px-6">
                    <div className="flex justify-between items-end gap-[24px] flex-wrap">
                        <div>
                            <p className="eyebrow">Support independent bookstores</p>
                            <h2 className="font-display font-black text-[clamp(1.6rem,3.2vw,2.3rem)] leading-[1.12] my-[16px] mb-[10px] tracking-[-0.01em]">
                                Buy indie. They host the events.
                            </h2>
                            <p className="text-text-dim max-w-[36em] text-[1.02rem]">
                                Every independent purchase supports the bookstores that host our signings and author talks.
                            </p>
                        </div>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-[16px] mt-[36px]">
                        {RETAILERS.filter(r => r.group === 'indie').map((retailer, i) => (
                            <IndieCard 
                                key={i} 
                                {...retailer} 
                                onClick={() => handleRetailerClick(retailer.name, retailer.url, 'indie')} 
                            />
                        ))}
                    </div>
                </section>

                <section className="bg-ink-2 border-t border-rule py-[70px]">
                    <div className="max-w-[1100px] mx-auto px-6 text-center flex flex-col items-center">
                        <p className="eyebrow">Reader Feedback</p>
                        <h2 className="font-display font-black text-[clamp(1.6rem,3.2vw,2.3rem)] leading-[1.12] my-[16px] mb-[10px] tracking-[-0.01em]">
                            Already read the book?
                        </h2>
                        <p className="text-text-dim max-w-[36em] text-[1.02rem] mb-[28px]">
                            Reviews are the lifeblood of independent authors. If you enjoyed the story, please consider leaving a quick review on Amazon to help others find it.
                        </p>
                        <a href="https://www.amazon.com/review/create-review/ref=cm_cr_othr_d_wr_but_top?ie=UTF8&channel=glance-detail&asin=B0GSF9DZC7" target="_blank" rel="noopener noreferrer" className="btn inline-block !bg-[#E63946] hover:!bg-[#D62828] !text-white !border-none shadow-md">
                            Leave an Amazon Review
                        </a>
                    </div>
                </section>
            </main>
        </>
    );
}
