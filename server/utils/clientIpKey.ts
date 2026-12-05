import type { Request } from 'express';
import { ipKeyGenerator } from 'express-rate-limit';
import { getClientIp } from '../middleware/securityMiddleware';

/**
 * The client key for rate limits, caps and lockouts: getClientIp, with an
 * IPv6 address grouped by its /64. One host gets a whole /64, so the full
 * address gave each of its 2^64 addresses its own budget (audit run-3).
 */
export function getClientIpKey(req: Request): string {
  const ip = getClientIp(req);
  return ip === 'unknown' ? ip : ipKeyGenerator(ip, 64);
}
