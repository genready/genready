/**
 * First-party analytics beacon. It sends no browser-stored identifier: reading
 * one for analytics would require cookie consent under ePrivacy, and GenReady
 * runs without a consent banner. The server counts unique visitors with a
 * daily-rotating hash instead (server/services/analyticsPrivacy.ts).
 */
export function trackEvent(event: string, data?: Record<string, any>) {
  fetch('/api/events', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ event, data }),
    credentials: 'include',
    keepalive: true,
  }).catch(() => {});
}
