import { CLIENT_ERROR_KINDS } from '@shared/clientErrors';
import { redactSecretPath } from '@shared/redactSecretPath';
import { automatedMark } from '@/lib/automated';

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

/** The file name of the main script. An old tab has the name of an older build. */
function entryScript(): string | undefined {
  if (typeof document === 'undefined') return undefined;
  const script = document.querySelector<HTMLScriptElement>(
    'script[type="module"][src*="/assets/index-"]',
  );
  return script?.src.split('/').pop();
}

/**
 * Send a browser error to the server (POST /api/client-errors), where it shows
 * up in Admin > Analytics. Each message is sent once per page load, at most
 * five in all, and a failed send is dropped: reporting must never make a bad
 * page worse.
 */
export function reportClientError(
  kind: ClientErrorKind,
  thrown: unknown,
  extraStack?: string,
): void {
  if (import.meta.env.DEV) return;
  const described = describeThrown(thrown);
  // An invite link carries its token in the path. It never leaves the browser.
  const message = redactSecretPath(described.message);
  const joined = [extraStack, described.stack].filter(Boolean).join('\n\n');
  const stack = joined ? redactSecretPath(joined) : undefined;
  const key = `${kind}:${message}`;
  if (!message || sent.has(key) || sent.size >= MAX_REPORTS_PER_PAGE) return;
  sent.add(key);
  fetch('/api/client-errors', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      kind,
      message,
      stack,
      path: redactSecretPath(window.location.pathname),
      entry: entryScript(),
      ...automatedMark(),
    }),
    credentials: 'include',
    keepalive: true,
  }).catch(() => {});
}

/**
 * React's `onRecoverableError` for hydrateRoot. A hydration mismatch (#418,
 * #423, #425) has a stack inside React only, which names nothing on our pages.
 * The component stack names the elements around the mismatch, so it goes
 * first: the server cuts the stack at 4000 characters. Setting this also stops
 * React's default report through the window error event, so each mismatch is
 * sent once.
 */
export function reportRecoverableError(
  error: unknown,
  errorInfo: { componentStack?: string | null },
): void {
  const componentStack = errorInfo.componentStack
    ? `Component stack:${errorInfo.componentStack}`
    : undefined;
  reportClientError('hydration', error, componentStack);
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
