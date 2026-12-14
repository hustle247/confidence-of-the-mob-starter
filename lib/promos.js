// Manual kill-switch: flip to false at any time to immediately revert to the evergreen layout.
export const CHRISTMAS_SPECIAL_ACTIVE = true;

// Auto-expiration timestamp: Dec 18, 2026 at 11:59:59 PM EST (Dec 19, 2026 04:59:59 UTC).
// After this timestamp, holiday copy expires cleanly back to the evergreen buy page & homepage.
export const CHRISTMAS_SPECIAL_EXPIRES_AT = '2026-12-19T04:59:59Z';

export const HOLIDAY_SHIPPING_USD = 9.99;

export const KINDLE_EBOOK_URL =
  'https://www.amazon.com/Confidence-Mob-Agent-Mafia-Then-Advised-ebook/dp/B0GSS9WHWC/ref=tmm_kin_swatch_0';

export function isChristmasSpecialActive(now = new Date()) {
  if (!CHRISTMAS_SPECIAL_ACTIVE) return false;
  return now.getTime() < new Date(CHRISTMAS_SPECIAL_EXPIRES_AT).getTime();
}
