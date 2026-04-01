import { getSessionId } from './session';

export function trackEvent(event: string, data?: Record<string, any>) {
  fetch('/api/events', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Session-Id': getSessionId(),
    },
    body: JSON.stringify({ event, data }),
    credentials: 'include',
    keepalive: true,
  }).catch(() => {});
}
