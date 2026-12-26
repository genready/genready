import rateLimit, { MemoryStore } from 'express-rate-limit';
import { isSelfHosted } from '../selfHost/mode';

/**
 * Limits for the forms of a self-hosted copy that has no CAPTCHA. authLimiter
 * does not count an answer with 200, and "Forgot password?" always gives one.
 * These count every request. The cloud skips them (see cloudResetLimit.ts).
 */
export const HOUR_MS = 60 * 60 * 1000;
export const RESETS_PER_VISITOR = 5;
export const RESETS_PER_ACCOUNT = 3;
export const VISITOR_LIMIT_MESSAGE = 'Too many requests from your network. Try again in 1 hour.';

const perHour = (limit: number) =>
  rateLimit({
    windowMs: HOUR_MS,
    limit,
    skip: () => !isSelfHosted(),
    legacyHeaders: false,
    message: { message: VISITOR_LIMIT_MESSAGE },
    validate: { trustProxy: false },
  });

export const resetLimiter = perHour(RESETS_PER_VISITOR);
export const registerLimiter = perHour(10);

const accountResets = new MemoryStore();
accountResets.init({ windowMs: HOUR_MS } as Parameters<MemoryStore['init']>[0]);

/** False when this account had its reset emails for this hour. Call it once for each email. */
export async function mayEmailReset(userId: string): Promise<boolean> {
  if (!isSelfHosted()) return true;
  const { totalHits } = await accountResets.increment(userId);
  return totalHits <= RESETS_PER_ACCOUNT;
}
