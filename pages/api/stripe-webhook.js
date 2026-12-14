import Stripe from 'stripe';
import { sendCapiEvent } from '../../lib/meta/capi';
import { parseStripeClientReferenceId } from '../../lib/attribution';

export const config = {
  api: {
    bodyParser: false,
  },
};

const HARDCOVER_LINK_SLUGS = ['3cI4gyeBpdEAcOCaH4bwk00', '5kQ9AScth9okaGu3eCbwk03'];
const PAPERBACK_LINK_SLUGS = ['aFa7sKfFt58429YdTgbwk01', 'dRm14mal9gQM3e2bL8bwk04'];

const GA4_MEASUREMENT_ID =
  process.env.GA4_MEASUREMENT_ID || process.env.NEXT_PUBLIC_GA4_ID || 'G-M63SWN9QMY';

async function sendGa4VerifiedPurchase({
  session,
  sku,
  format,
  externalId,
  attribution,
}) {
  const apiSecret = process.env.GA4_API_SECRET;
  if (!apiSecret) {
    console.warn('[Stripe Webhook] GA4_API_SECRET not configured; skipping GA4 Measurement Protocol purchase.');
    return false;
  }

  const totalValue = (session.amount_total ?? 0) / 100;
  const shippingValue = (session.total_details?.amount_shipping ?? 0) / 100;
  const taxValue = (session.total_details?.amount_tax ?? 0) / 100;
  const currency = (session.currency || 'usd').toUpperCase();

  // Never include customer names, emails, phone numbers, or gift notes (session.custom_fields).
  const eventParams = {
    transaction_id: session.id,
    value: totalValue,
    currency,
    shipping: shippingValue,
    tax: taxValue,
    format,
    payment_status: session.payment_status,
    ...(attribution.utm_source ? { source: attribution.utm_source, utm_source: attribution.utm_source } : {}),
    ...(attribution.utm_medium ? { medium: attribution.utm_medium, utm_medium: attribution.utm_medium } : {}),
    ...(attribution.utm_campaign ? { campaign: attribution.utm_campaign, utm_campaign: attribution.utm_campaign } : {}),
    items: [
      {
        item_id: sku,
        item_name: format === 'hardcover' ? 'Confidence of The Mob (Signed Hardcover)' : 'Confidence of The Mob (Signed Paperback)',
        item_variant: format,
        price: Math.max(0, Number((totalValue - shippingValue - taxValue).toFixed(2))),
        quantity: 1,
      },
    ],
  };

  try {
    const endpoint = `https://www.google-analytics.com/mp/collect?measurement_id=${encodeURIComponent(GA4_MEASUREMENT_ID)}&api_secret=${encodeURIComponent(apiSecret)}`;
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        client_id: externalId || `stripe.${session.id}`,
        events: [{ name: 'purchase', params: eventParams }],
      }),
    });
    if (!res.ok) {
      console.error('[Stripe Webhook] GA4 MP purchase failed:', res.status, await res.text());
    }
    return res.ok;
  } catch (err) {
    console.error('[Stripe Webhook] GA4 MP fetch error:', err);
    return false;
  }
}

// In-memory cache of payment_link ID (plink_...) -> SKU ('cotm-hardcover-signed' | 'cotm-paperback-signed' | null)
const paymentLinkSkuCache = new Map();

async function getRawBody(req) {
  const chunks = [];
  for await (const chunk of req) {
    chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
  }
  return Buffer.concat(chunks);
}

async function resolveSkuFromPaymentLink(stripe, paymentLink) {
  if (!paymentLink) return null;
  const plinkId = typeof paymentLink === 'string' ? paymentLink : paymentLink.id;
  if (!plinkId) return null;

  if (process.env.STRIPE_HARDCOVER_PAYMENT_LINK_ID && plinkId === process.env.STRIPE_HARDCOVER_PAYMENT_LINK_ID) {
    return 'cotm-hardcover-signed';
  }
  if (process.env.STRIPE_PAPERBACK_PAYMENT_LINK_ID && plinkId === process.env.STRIPE_PAPERBACK_PAYMENT_LINK_ID) {
    return 'cotm-paperback-signed';
  }

  if (paymentLinkSkuCache.has(plinkId)) {
    return paymentLinkSkuCache.get(plinkId);
  }

  let plinkObj;
  try {
    plinkObj =
      typeof paymentLink === 'object' && paymentLink.url
        ? paymentLink
        : await stripe.paymentLinks.retrieve(plinkId);
  } catch (err) {
    console.error(`[Stripe Webhook] Failed to retrieve payment_link (${plinkId}):`, err);
    throw err;
  }

  const url = plinkObj?.url || '';
  let sku = null;
  if (HARDCOVER_LINK_SLUGS.some((slug) => url.includes(slug))) {
    sku = 'cotm-hardcover-signed';
  } else if (PAPERBACK_LINK_SLUGS.some((slug) => url.includes(slug))) {
    sku = 'cotm-paperback-signed';
  }

  paymentLinkSkuCache.set(plinkId, sku);
  return sku;
}

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', ['POST']);
    return res.status(405).json({ message: 'Method Not Allowed' });
  }

  const secretKey = process.env.STRIPE_SECRET_KEY;
  const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET;

  if (!secretKey || !webhookSecret) {
    console.error('[Stripe Webhook] Missing STRIPE_SECRET_KEY or STRIPE_WEBHOOK_SECRET');
    return res.status(500).json({ message: 'Stripe webhook not configured' });
  }

  const stripe = new Stripe(secretKey);
  const sig = req.headers['stripe-signature'];

  let event;
  try {
    const rawBody = await getRawBody(req);
    event = stripe.webhooks.constructEvent(rawBody, sig, webhookSecret);
  } catch (err) {
    console.error('[Stripe Webhook] Signature verification failed:', err.message);
    return res.status(400).json({ message: `Webhook Error: ${err.message}` });
  }

  // Always return 200 to Stripe after a valid signature, even if downstream CAPI call fails
  try {
    if (event.type === 'checkout.session.completed') {
      const session = event.data.object;

      // 1. Only fire Purchase when session.payment_status === 'paid'
      if (session.payment_status !== 'paid') {
        return res.status(200).json({ received: true, skipped: 'unpaid' });
      }

      // 2. Map session.payment_link to SKU; ignore sessions from any other payment link
      const sku = await resolveSkuFromPaymentLink(stripe, session.payment_link);
      if (!sku) {
        return res.status(200).json({ received: true, skipped: 'unmatched_payment_link' });
      }

      const format = sku === 'cotm-hardcover-signed' ? 'hardcover' : 'paperback';
      const { externalId, attribution } = parseStripeClientReferenceId(session.client_reference_id);

      // Count purchases strictly from verified Stripe paid sessions — never send names, emails, or gift notes.
      const { ok } = await sendCapiEvent({
        eventName: 'Purchase',
        eventId: `order_${session.id}`,
        actionSource: 'website',
        eventSourceUrl: 'https://www.confidenceofthemob.com/buy-book',
        customData: {
          value: (session.amount_total ?? 0) / 100,
          currency: (session.currency || 'usd').toUpperCase(),
          content_ids: [sku],
          content_type: 'product',
          format,
          order_id: session.id,
          ...attribution,
        },
        externalId,
      });

      if (!ok) {
        console.error('[Stripe Webhook] CAPI Purchase call failed for session:', session.id);
      }

      await sendGa4VerifiedPurchase({
        session,
        sku,
        format,
        externalId,
        attribution,
      });
    }
  } catch (err) {
    console.error('[Stripe Webhook] Error processing checkout.session.completed:', err);
  }

  return res.status(200).json({ received: true });
}
