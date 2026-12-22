import type { QueryClient } from '@tanstack/react-query';
import type { AccountView } from '@shared/ee/agency';

/** Codes of a 403 that mean the account changed since the page loaded its user. */
const ACCOUNT_REFUSALS = new Set(['SEAT_SUSPENDED', 'CLIENT_ACCOUNT']);
const AUTH_KEY = ['/api/auth/user'] as const;
/** The account is read again at most this often, so a page full of refused queries asks once. */
const MIN_GAP_MS = 5000;

interface ErrorLike {
  status?: unknown;
  body?: { code?: unknown; error?: unknown };
}

function refusalCode(error: unknown): string | null {
  const { status, body } = (error ?? {}) as ErrorLike;
  if (status !== 403 || !body) return null;
  const nested = body.error as { code?: unknown } | undefined;
  const code = body.code ?? (typeof nested === 'object' ? nested?.code : undefined);
  return typeof code === 'string' && ACCOUNT_REFUSALS.has(code) ? code : null;
}

/**
 * A paused member or a client login gets 403 SEAT_SUSPENDED or CLIENT_ACCOUNT
 * from every data API. The cached user (5 minutes) still has the old account,
 * so the page would stay broken until a reload. Read the user again: the
 * account gate then shows the pause page or moves the client to the portal.
 *
 * Returns a function for the caches' onError. It does nothing when the cached
 * account already says paused or client (the gate has acted), for the user
 * query itself, and more than once in 5 seconds.
 */
export function createAccountRefusalHandler(client: () => QueryClient) {
  let lastAt = 0;
  return (error: unknown, queryKey?: readonly unknown[]): void => {
    if (!refusalCode(error)) return;
    if (queryKey && queryKey[0] === AUTH_KEY[0]) return;
    const qc = client();
    const cached = qc.getQueryData<{ account?: AccountView } | null>(AUTH_KEY);
    const account = cached?.account;
    if (account && (account.off || account.role === 'client')) return;
    const now = Date.now();
    if (now - lastAt < MIN_GAP_MS) return;
    lastAt = now;
    void qc.invalidateQueries({ queryKey: AUTH_KEY });
  };
}
