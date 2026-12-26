import { createHmac, randomBytes } from 'node:crypto';
import type { Request } from 'express';
import { MemoryStore, ipKeyGenerator } from 'express-rate-limit';
import { isSelfHosted } from '../selfHost/mode';
import { HOUR_MS, RESETS_PER_ACCOUNT, RESETS_PER_VISITOR } from './selfHostLimiters';

/**
 * The limit of "Forgot password?" in the cloud, with the numbers of a
 * self-hosted copy. That one answers a visitor over the limit with 429; here
 * the caller gives its normal answer, so nothing shows that a limit exists.
 */
const requests = new MemoryStore();
requests.init({ windowMs: HOUR_MS } as Parameters<MemoryStore['init']>[0]);

// The memory of the process holds no email address, only this hash of it.
const HASH_KEY = randomBytes(32);
const emailKey = (email: string) =>
  createHmac('sha256', HASH_KEY).update(email.toLowerCase()).digest('hex');

const isWithin = async (key: string, limit: number) =>
  (await requests.increment(key)).totalHits <= limit;

/**
 * False when this visitor or this email address had its requests for the hour.
 * It counts every address, also one without an account. Call it once for each
 * request, before the look-up of the account.
 */
export async function mayRequestReset(req: Request, email: string): Promise<boolean> {
  if (isSelfHosted()) return true;
  // One host gets a whole IPv6 /64, so its addresses count as one visitor, as in loginLockout.ts.
  const visitor = ipKeyGenerator(req.ip ?? 'unknown', 64);
  // A refused visitor does not use the limit of the address.
  return (
    (await isWithin(`visitor:${visitor}`, RESETS_PER_VISITOR)) &&
    (await isWithin(`email:${emailKey(email)}`, RESETS_PER_ACCOUNT))
  );
}
