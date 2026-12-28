import Head from 'next/head';
import Script from 'next/script';
import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/router';
import { trackEvent, FB_PIXEL_ID, ensureExternalId } from '../lib/meta-capi';
import { hasAnalyticsConsent } from '../lib/consent';
import { captureAttributionFromUrl, GA4_MEASUREMENT_ID } from '../lib/analytics';
import '../styles/globals.css';
import Layout from '../components/Layout';
import { Analytics } from "@vercel/analytics/next";
import { RETAILERS } from "../lib/retailers";
import localFont from 'next/font/local';

const libreFranklin = localFont({
  src: '../styles/fonts/libre-franklin-latin.woff2',
  weight: '500 900',
  style: 'normal',
  display: 'swap',
  variable: '--font-display',
});

const sourceSerif4 = localFont({
  src: [
    {
      path: '../styles/fonts/source-serif-4-latin.woff2',
      weight: '400 600',
      style: 'normal',
    },
    {
      path: '../styles/fonts/source-serif-4-latin-italic.woff2',
      weight: '400 600',
      style: 'italic',
    },
  ],
  display: 'swap',
  variable: '--font-body',
});

const specialElite = localFont({
  src: '../styles/fonts/special-elite-latin.woff2',
  weight: '400',
  style: 'normal',
  display: 'swap',
  variable: '--font-type',
});

function MyApp({ Component, pageProps }) {
  const router = useRouter();
  const lastTrackedUrlRef = useRef(null);
  const [analyticsConsented, setAnalyticsConsented] = useState(false);

  useEffect(() => {
    captureAttributionFromUrl();

    const initMetaPixelIfConsented = () => {
      if (!hasAnalyticsConsent()) return false;
      setAnalyticsConsented(true);
      const eid = ensureExternalId();
      if (window.fbq && !window._cotmFbqInitialized) {
        window.fbq.disablePushState = true;
        window.fbq.allowDuplicatePageViews = true;
        window.fbq('init', FB_PIXEL_ID, { external_id: eid });
        window._cotmFbqInitialized = true;
      }
      return true;
    };

    const trackCurrentPageView = (url) => {
      if (!initMetaPixelIfConsented()) return;
      if (lastTrackedUrlRef.current === url) return;
      lastTrackedUrlRef.current = url;
      trackEvent('PageView');
    };

    const initialUrl = window.location.pathname + window.location.search;
    trackCurrentPageView(initialUrl);

    const handleRouteChange = (url) => {
      captureAttributionFromUrl();
      trackCurrentPageView(url);
    };

    const handleConsentChange = (e) => {
      const granted = Boolean(e?.detail?.granted);
      setAnalyticsConsented(granted);
      if (granted) {
        const currentUrl = window.location.pathname + window.location.search;
        trackCurrentPageView(currentUrl);
      }
    };

    router.events.on('routeChangeComplete', handleRouteChange);
    window.addEventListener('cotm:consent', handleConsentChange);
    return () => {
      router.events.off('routeChangeComplete', handleRouteChange);
      window.removeEventListener('cotm:consent', handleConsentChange);
    };
  }, [router.events]);

  return (
    <div className={`${libreFranklin.variable} ${sourceSerif4.variable} ${specialElite.variable} font-body text-text bg-ink`}>
      <Layout>
      <Head>
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <link rel="icon" href="/favicon.png" />
        <link rel="apple-touch-icon" href="/favicon.png" />
        <link rel="manifest" href="/site.webmanifest" />
        


        {/* Global JSON-LD Schema: Book & Author */}
        <script type="application/ld+json" dangerouslySetInnerHTML={{__html: JSON.stringify({
            "@context": "https://schema.org",
            "@graph": [
              {
                "@type": "Book",
                "name": "Confidence of The Mob",
                "author": {
                  "@type": "Person",
                  "name": "Eddy Manfred Inserra III"
                },
                "image": "https://confidenceofthemob.com/images/book_no_bg_og.jpg",
                "description": "The never-before-seen true story of IRS Agent Fred Pastore, compiled from declassified government files.",
                "offers": RETAILERS.filter(r => r.verified).map(r => ({
                  "@type": "Offer",
                  "url": r.url,
                  "availability": "https://schema.org/InStock",
                  "priceCurrency": "USD",
                  "price": "16.99",
                  "seller": { "@type": "Organization", "name": r.name }
                }))
              },
              {
                "@type": "Person",
                "name": "Fred Pastore",
                "jobTitle": "Supervisory Criminal Investigator (Tax Fraud)",
                "worksFor": {
                  "@type": "GovernmentOrganization",
                  "name": "Internal Revenue Service"
                }
              }
            ]
          })}} />
      </Head>
      {/* Google Analytics (Consent Mode v2 aware) */}
      <Script id="google-analytics-consent" strategy="afterInteractive">
        {`
          window.dataLayer = window.dataLayer || [];
          function gtag(){window.dataLayer.push(arguments);}
          window.gtag = gtag;
          var savedConsent = null;
          try { savedConsent = window.localStorage.getItem('cookie_consent'); } catch (e) {}
          var consentGranted = savedConsent === 'true' || savedConsent === 'accepted';
          var initialMode = consentGranted ? 'granted' : 'denied';
          gtag('consent', 'default', {
            ad_storage: initialMode,
            analytics_storage: initialMode,
            ad_user_data: initialMode,
            ad_personalization: initialMode
          });
          gtag('js', new Date());
          gtag('config', '${GA4_MEASUREMENT_ID}');
        `}
      </Script>
      <Script src={`https://www.googletagmanager.com/gtag/js?id=${GA4_MEASUREMENT_ID}`} strategy="afterInteractive" />
      {/* Meta Pixel (only loaded and initialized after analytics consent) */}
      {analyticsConsented && (
        <Script
          id="fb-pixel"
          strategy="afterInteractive"
          dangerouslySetInnerHTML={{
            __html: `
              !function(f,b,e,v,n,t,s)
              {if(f.fbq)return;n=f.fbq=function(){n.callMethod?
              n.callMethod.apply(n,arguments):n.queue.push(arguments)};
              if(!f._fbq)f._fbq=n;n.push=n;n.loaded=!0;n.version='2.0';
              n.queue=[];t=b.createElement(e);t.async=!0;
              t.src=v;s=b.getElementsByTagName(e)[0];
              s.parentNode.insertBefore(t,s)}(window, document,'script',
              'https://connect.facebook.net/en_US/fbevents.js');
              var eid=(document.cookie.match(/(?:^|; )cotm_eid=([^;]*)/)||[])[1];
              if(!eid){eid=crypto.randomUUID();document.cookie='cotm_eid='+eid+'; path=/; max-age=31536000; SameSite=Lax';}
              fbq.disablePushState = true;
              fbq.allowDuplicatePageViews = true;
              fbq('init', '${FB_PIXEL_ID}', {external_id: eid});
              window._cotmFbqInitialized = true;
            `,
          }}
        />
      )}
      <Component {...pageProps} />
      <Analytics beforeSend={(event) => (hasAnalyticsConsent() ? event : null)} />
      </Layout>
    </div>
  );
}

export default MyApp;
