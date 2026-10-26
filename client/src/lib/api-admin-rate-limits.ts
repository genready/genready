import { apiRequest, ApiError } from './queryClient';

export type RateLimitWindow = 'minute' | 'hour' | 'day';

/** One row of GET /api/admin/rate-limits (server/routes/adminRateLimits.ts). */
export interface AdminRateLimit {
  key: string;
  prefix: string;
  subject: string;
  label: string;
  hits: number;
  max: number | null;
  window: RateLimitWindow | null;
  usedUp: boolean;
  resetAt: string;
}

export interface AdminRateLimitList {
  limits: AdminRateLimit[];
  truncated: boolean;
}

export const adminRateLimitsApi = {
  list: async (q: string) => {
    const query = q ? `?${new URLSearchParams({ q }).toString()}` : '';
    const res = await apiRequest(`/api/admin/rate-limits${query}`, 'GET');
    return (await res.json()) as AdminRateLimitList;
  },
  reset: async (key: string) => {
    const res = await apiRequest('/api/admin/rate-limits/reset', 'POST', { key });
    return (await res.json()) as { message: string; key: string };
  },
};

const WINDOW_WORD: Record<RateLimitWindow, string> = {
  minute: 'a minute',
  hour: 'an hour',
  day: 'a day',
};

/** "3 of 3 a day", or "12 a minute" when the maximum depends on the plan. */
export function formatRateLimitUsage(limit: AdminRateLimit): string {
  const per = limit.window ? ` ${WINDOW_WORD[limit.window]}` : '';
  if (limit.max === null) return `${limit.hits}${per}`;
  return `${limit.hits} of ${limit.max}${per}`;
}

export function formatRateLimitConfirmation(limit: AdminRateLimit): string {
  return (
    `This sets "${limit.label}" for ${limit.subject} back to 0. ` +
    'The next request starts a new window. Other counters for the same site or address stay as they are.'
  );
}

/**
 * The message for a failed reset. A 404 (the window ended, so the row is
 * gone) is not an error for the admin: the counter is already at 0.
 */
export function describeRateLimitResetFailure(error: unknown): {
  alreadyGone: boolean;
  message: string;
} {
  if (error instanceof ApiError && error.body?.reason === 'not_found') {
    return { alreadyGone: true, message: 'This counter already ended. Nothing to reset.' };
  }
  return {
    alreadyGone: false,
    message: (error as Error | null)?.message ?? 'Failed to reset the counter. Try again.',
  };
}
