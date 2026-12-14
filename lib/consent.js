const CONSENT_KEY = 'cookie_consent';

export function getConsentStatus() {
  if (typeof window === 'undefined') return 'unset';
  try {
    const val = window.localStorage.getItem(CONSENT_KEY);
    if (val === 'true' || val === 'accepted') return 'granted';
    if (val === 'declined' || val === 'false') return 'denied';
  } catch {}
  return 'unset';
}

export function hasAnalyticsConsent() {
  return getConsentStatus() === 'granted';
}

export function setConsentStatus(choice) {
  if (typeof window === 'undefined') return;
  const granted = choice === 'accepted' || choice === 'true';
  try {
    window.localStorage.setItem(CONSENT_KEY, granted ? 'accepted' : 'declined');
  } catch {}

  if (typeof window.gtag === 'function') {
    const mode = granted ? 'granted' : 'denied';
    window.gtag('consent', 'update', {
      ad_storage: mode,
      analytics_storage: mode,
      ad_user_data: mode,
      ad_personalization: mode,
    });
  }

  window.dispatchEvent(new CustomEvent('cotm:consent', { detail: { granted } }));
}
