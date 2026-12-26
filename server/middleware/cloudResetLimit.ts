import { createHmac, randomBytes } from 'node:crypto';
import type { Request } from 'express';
import { MemoryStore, ipKeyGenerator } from 'express-rate-limit';
import { isSelfHosted } from '../selfHost/mode';
import { HOUR_MS, RESETS_PER_ACCOUNT, RESETS_PER_VISITOR } from './selfHostLimiters';

/**
 * The limits of "Forgot password?" in the cloud, with the numbers of a
 * self-hosted copy. Both count a request before the look-up of the account.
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
 * False when this visitor had its requests for the hour. It does not depend on
 * the email address, so the answer can say it: it tells nothing about an account.
 */
export async function mayVisitorReset(req: Request): Promise<boolean> {
  if (isSelfHosted()) return true;
  // One host gets a whole IPv6 /64, so its addresses count as one visitor, as in loginLockout.ts.
  return isWithin(`visitor:${ipKeyGenerator(req.ip ?? 'unknown', 64)}`, RESETS_PER_VISITOR);
}

/**
 * False when this email address had its requests for the hour, also when it has
 * no account. The caller gives its normal answer then.
 */
export async function mayAddressReset(email: string): Promise<boolean> {
  if (isSelfHosted()) return true;
  return isWithin(`email:${emailKey(email)}`, RESETS_PER_ACCOUNT);
}
