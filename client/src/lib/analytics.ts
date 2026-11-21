import { campaignFromSearch } from '@shared/utm';

/**
 * First-party analytics beacon. It sends no browser-stored identifier: reading
 * one for analytics would require cookie consent under ePrivacy, and GenReady
 * runs without a consent banner. The server counts unique visitors with a
 * daily-rotating hash instead (server/services/analyticsPrivacy.ts).
 *
 * Campaign tags (utm_*, or a ref=<site> value) are read from the address of the current page, the
 * link the visitor followed. They are never stored on the device.
 */
export function trackEvent(event: string, data?: Record<string, any>) {
  const utm =
    typeof window === 'undefined'
      ? {}
      : campaignFromSearch(new URLSearchParams(window.location.search));
  fetch('/api/events', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ event, data, ...(Object.keys(utm).length ? { utm } : {}) }),
    credentials: 'include',
    keepalive: true,
  }).catch(() => {});
}
