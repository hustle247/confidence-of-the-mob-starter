function sanitizeToken(value, maxLen = 32) {
  if (!value) return '';
  return String(value)
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, maxLen);
}

/**
 * Builds a Stripe-safe client_reference_id (alphanumeric, '-', '_' only, <= 200 chars).
 * Preserves existing cotm_eid as the leading token and appends compact UTM tags when present.
 */
export function buildStripeClientReferenceId(eid, attribution = {}) {
  const cleanEid = eid ? String(eid).replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64) : '';
  const source = sanitizeToken(attribution.utm_source || attribution.ref, 28);
  const medium = sanitizeToken(attribution.utm_medium, 24);
  const campaign = sanitizeToken(attribution.utm_campaign, 36);

  const suffixParts = [];
  if (source) suffixParts.push(`s-${source}`);
  if (medium) suffixParts.push(`m-${medium}`);
  if (campaign) suffixParts.push(`c-${campaign}`);

  if (!cleanEid && suffixParts.length === 0) return '';
  if (suffixParts.length === 0) return cleanEid;

  const base = cleanEid || 'anon';
  return `${base}__${suffixParts.join('__')}`.slice(0, 200);
}

/**
 * Parses a Stripe session.client_reference_id created by buildStripeClientReferenceId.
 * Safe for both legacy raw cotm_eid values and UTM-tagged values.
 */
export function parseStripeClientReferenceId(clientRefId) {
  if (!clientRefId || typeof clientRefId !== 'string') {
    return { externalId: undefined, attribution: {} };
  }

  const parts = clientRefId.split('__');
  const first = parts[0];
  const externalId = first && first !== 'anon' ? first : undefined;
  const attribution = {};

  for (let i = 1; i < parts.length; i++) {
    const part = parts[i];
    if (part.startsWith('s-')) attribution.utm_source = part.slice(2);
    else if (part.startsWith('m-')) attribution.utm_medium = part.slice(2);
    else if (part.startsWith('c-')) attribution.utm_campaign = part.slice(2);
  }

  return { externalId, attribution };
}
