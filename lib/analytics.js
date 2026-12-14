import { trackEvent, getCookie, ensureExternalId } from './meta-capi';
import { getConsentStatus, hasAnalyticsConsent, setConsentStatus } from './consent';
import { buildStripeClientReferenceId, parseStripeClientReferenceId } from './attribution';

export {
  getConsentStatus,
  hasAnalyticsConsent,
  setConsentStatus,
  buildStripeClientReferenceId,
  parseStripeClientReferenceId,
};

export const GA4_MEASUREMENT_ID = process.env.NEXT_PUBLIC_GA4_ID || 'G-M63SWN9QMY';

const ATTRIBUTION_KEY = 'cotm_attribution';
const UTM_KEYS = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term', 'ref'];

/**
 * Captures UTM / campaign query parameters from the current URL into sessionStorage
 * so attribution survives navigation from newsletter, social, or press links to /buy-book.
 */
export function captureAttributionFromUrl() {
  if (typeof window === 'undefined') return {};
  try {
    const params = new URLSearchParams(window.location.search);
    const incoming = {};
    let hasIncoming = false;

    for (const key of UTM_KEYS) {
      const raw = params.get(key);
      if (raw && raw.trim()) {
        incoming[key] = raw.trim().slice(0, 100);
        hasIncoming = true;
      }
    }

    if (hasIncoming) {
      const merged = { ...getStoredAttribution(), ...incoming };
      window.sessionStorage.setItem(ATTRIBUTION_KEY, JSON.stringify(merged));
      return merged;
    }
  } catch {}
  return getStoredAttribution();
}

export function getStoredAttribution() {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.sessionStorage.getItem(ATTRIBUTION_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

export function getAttributionParams() {
  const attr = getStoredAttribution();
  const out = {};
  if (attr.utm_source) out.utm_source = attr.utm_source;
  if (attr.utm_medium) out.utm_medium = attr.utm_medium;
  if (attr.utm_campaign) out.utm_campaign = attr.utm_campaign;
  if (attr.utm_content) out.utm_content = attr.utm_content;
  if (attr.ref && !attr.utm_source) out.utm_source = attr.ref;
  return out;
}

export function getActiveExternalId() {
  if (typeof window === 'undefined') return undefined;
  if (hasAnalyticsConsent()) {
    return ensureExternalId();
  }
  return getCookie('cotm_eid');
}

function sendGtagEvent(eventName, params = {}) {
  if (typeof window === 'undefined' || !hasAnalyticsConsent()) return;
  if (typeof window.gtag === 'function') {
    window.gtag('event', eventName, {
      ...getAttributionParams(),
      ...params,
    });
  }
}

export function trackBuyPageView({ holidayActive }) {
  if (!hasAnalyticsConsent()) return;
  const attribution = getAttributionParams();
  const payload = {
    content_type: 'product',
    content_ids: ['9798995080404'],
    content_name: 'Confidence of The Mob',
    offer: holidayActive ? 'holiday_signed' : 'standard',
    value: 16.99,
    currency: 'USD',
    ...attribution,
  };
  trackEvent('ViewContent', payload);
  sendGtagEvent('buy_page_view', {
    offer: holidayActive ? 'holiday_signed' : 'standard',
    currency: 'USD',
    value: 16.99,
  });
}

export function trackStripeCheckoutClick({ format, value, shipping = 9.99, offer = 'holiday_signed', sku }) {
  if (!hasAnalyticsConsent()) return;
  const attribution = getAttributionParams();
  const itemId = sku || (format === 'hardcover' ? 'cotm-hardcover-signed' : 'cotm-paperback-signed');

  trackEvent('InitiateCheckout', {
    channel: 'direct_stripe',
    retailer: 'stripe',
    format,
    offer,
    value,
    shipping,
    currency: 'USD',
    content_ids: [itemId],
    content_type: 'product',
    ...attribution,
  });

  sendGtagEvent('stripe_checkout_click', {
    format,
    offer,
    item_id: itemId,
    value,
    shipping,
    currency: 'USD',
  });

  sendGtagEvent('begin_checkout', {
    currency: 'USD',
    value,
    items: [
      {
        item_id: itemId,
        item_name: `Confidence of The Mob (${format === 'hardcover' ? 'Signed Hardcover' : 'Signed Paperback'})`,
        item_variant: offer,
        price: value,
        quantity: 1,
      },
    ],
  });
}

export function trackOutboundRetailerClick({ retailer, format = 'paperback', value = 16.99, group = 'major', sourcePage = '/buy-book', sku }) {
  if (!hasAnalyticsConsent()) return;
  const attribution = getAttributionParams();
  const slug = String(retailer || 'retailer').toLowerCase().replace(/[^a-z0-9]+/g, '');
  const itemId = sku || `cotm-${slug}`;

  // Kept strictly distinct from direct Stripe checkout clicks (InitiateCheckout / begin_checkout).
  trackEvent('OutboundRetailerClick', {
    channel: 'outbound_retailer',
    retailer: slug === 'bookshoporg' ? 'bookshop' : slug,
    retailer_name: retailer,
    retailer_group: group,
    format,
    source_page: sourcePage,
    value,
    currency: 'USD',
    content_ids: [itemId],
    content_type: 'product',
    ...attribution,
  });

  sendGtagEvent('outbound_retailer_click', {
    retailer: slug === 'bookshoporg' ? 'bookshop' : slug,
    retailer_name: retailer,
    retailer_group: group,
    format,
    source_page: sourcePage,
    item_id: itemId,
    value,
    currency: 'USD',
    transport_type: 'beacon',
  });
}

export function trackDossierSignupSuccess({ sourcePage, signupContext, campaign }) {
  if (!hasAnalyticsConsent()) return;
  const attribution = getAttributionParams();

  // Never pass email or name PII to analytics.
  trackEvent('Lead', {
    content_name: 'dossier_newsletter',
    source_page: sourcePage,
    signup_context: signupContext,
    campaign,
    ...attribution,
  });

  sendGtagEvent('dossier_signup_success', {
    source_page: sourcePage,
    signup_context: signupContext,
    campaign,
  });

  sendGtagEvent('generate_lead', {
    method: signupContext || 'newsletter_form',
    source_page: sourcePage,
  });
}
