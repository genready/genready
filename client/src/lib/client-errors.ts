import { CLIENT_ERROR_KINDS } from '@shared/clientErrors';

type ClientErrorKind = (typeof CLIENT_ERROR_KINDS)[number];

/** A page that throws in a loop sends this many reports, then stops. */
const MAX_REPORTS_PER_PAGE = 5;

const sent = new Set<string>();

/** Turn whatever was thrown into a message and stack. */
export function describeThrown(thrown: unknown): { message: string; stack?: string } {
  if (thrown instanceof Error) {
    return { message: `${thrown.name}: ${thrown.message}`, stack: thrown.stack };
  }
  if (typeof thrown === 'string') return { message: thrown };
  try {
    return { message: JSON.stringify(thrown) ?? String(thrown) };
  } catch {
    return { message: String(thrown) };
  }
}

/**
 * Send a browser error to the server (POST /api/client-errors), where it shows
 * up in Admin > Analytics. Each message is sent once per page load, at most
 * five in all, and a failed send is dropped: reporting must never make a bad
 * page worse.
 */
export function reportClientError(kind: ClientErrorKind, thrown: unknown): void {
  if (import.meta.env.DEV) return;
  const { message, stack } = describeThrown(thrown);
  const key = `${kind}:${message}`;
  if (!message || sent.has(key) || sent.size >= MAX_REPORTS_PER_PAGE) return;
  sent.add(key);
  fetch('/api/client-errors', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ kind, message, stack, path: window.location.pathname }),
    credentials: 'include',
    keepalive: true,
  }).catch(() => {});
}

/**
 * Catch what React's error boundary cannot: errors thrown in event handlers,
 * timers and promises. Resource load failures (a missing image) are not code
 * errors, and "Script error." from another origin carries nothing to act on.
 */
export function installClientErrorReporting(): void {
  window.addEventListener('error', (event) => {
    if (!event.error && (!event.message || event.message === 'Script error.')) return;
    reportClientError('error', event.error ?? event.message);
  });
  window.addEventListener('unhandledrejection', (event) => {
    reportClientError('unhandledrejection', event.reason);
  });
}

/** Test hook: forget what this page has already sent. */
export function resetClientErrorReporting(): void {
  sent.clear();
}
