import type { Request, Response } from 'express';
import rateLimit, { ipKeyGenerator, type Options } from 'express-rate-limit';
import { sql } from 'drizzle-orm';
import { db } from '../../db';
import { PgRateLimitStore } from '../../middleware/pgRateLimitStore';
import { apiRateLimited } from '../../utils/apiResponse';
import { logWpAccountOutcome } from './audit';

export const DAY_MS = 24 * 60 * 60 * 1000;
export const PROOF_REUSE_WINDOW_MS = 10 * 60 * 1000;

/**
 * The caller's address for the WordPress limits. req.ip, not getClientIp:
 * production trusts the loopback hop (Caddy); req.ip is the client address
 * Caddy writes. The tests use the number 1, which gives the same req.ip over
 * supertest's loopback connection. getClientIp first reads headers such as
 * cf-connecting-ip that any caller can set. IPv6 counts by its /64 prefix,
 * and an IPv4-mapped address counts as the IPv4 address.
 */
export function clientIpKey(req: Request): string {
  return ipKeyGenerator(req.ip ?? 'unknown', 64);
}

function dailyLimiter(
  prefix: string,
  limit: number,
  key: (req: Request, res: Response) => string,
  message: string,
  onLimit?: (req: Request, res: Response) => void,
) {
  return rateLimit({
    windowMs: DAY_MS,
    limit,
    standardHeaders: true,
    legacyHeaders: false,
    store: new PgRateLimitStore(prefix),
    keyGenerator: (req, res) => key(req, res),
    handler: (req, res) => {
      onLimit?.(req, res);
      apiRateLimited(req, res, message, DAY_MS / 1000);
    },
  });
}

/** 30 scans a day from one address (spec D4). Runs after the body check. */
export const wpScanIpLimiter = dailyLimiter(
  'wpscan-ip',
  30,
  (req) => clientIpKey(req),
  'Too many scans from this network today. Try again tomorrow, or create a free account.',
);

/** 3 scans a day for each site host, every page and every failed scan (D2, D5). */
export const wpScanHostLimiter = dailyLimiter(
  'wpscan-host',
  3,
  (_req, res) => (res.locals.wpScan as { host: string }).host,
  'This site has used its free scans for today. Try again later, or create a free account.',
);

/** 5 account requests a day from one address, before the proof (5.5 step 3). */
export const wpAccountIpLimiter = dailyLimiter(
  'wpacct-ip',
  5,
  (req) => clientIpKey(req),
  'Too many account requests today. Try again tomorrow.',
  (req, res) =>
    logWpAccountOutcome(
      req,
      (res.locals.wpAccount as { host?: string } | undefined)?.host ?? null,
      'RATE_LIMITED',
    ),
);

/** Each poll reads the database; the plugin polls 12 times a minute (R8). */
export const wpReadLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 120,
  standardHeaders: true,
  legacyHeaders: false,
  store: new PgRateLimitStore('wpscan-read'),
  keyGenerator: (req) => clientIpKey(req),
  handler: (req, res) => apiRateLimited(req, res, 'Too many requests. Please slow down.', 60),
});

const accountHostStore = new PgRateLimitStore('wpacct-host');
accountHostStore.init({ windowMs: DAY_MS } as Options);

/**
 * 3 account requests a day for each host, counted only after the proof
 * passed (5.5 step 5), so a stranger cannot use up the budget of a site.
 * Called inside the route, after the proof, so it is not a middleware.
 */
export async function hitAccountHostLimit(
  host: string,
): Promise<{ allowed: true } | { allowed: false; resetTime: Date }> {
  const { totalHits, resetTime } = await accountHostStore.increment(host);
  if (totalHits <= 3) return { allowed: true };
  return { allowed: false, resetTime: resetTime ?? new Date(Date.now() + DAY_MS) };
}

const PROOF_KEY_PREFIX = 'wpproof';

/**
 * True the first time a proof ID is presented in 10 minutes. The plugin
 * answers a proof once, but a CDN rule that caches everything can serve the
 * secret again; this refuses the replay on the server too. Its own query,
 * not PgRateLimitStore: the store fails open on a database error, and a
 * single-use check must fail closed, so this throws instead. The row has the
 * key wpproof:<proofId>; an expired row counts as unused.
 */
export async function firstUseOfProof(proofId: string): Promise<boolean> {
  const key = `${PROOF_KEY_PREFIX}:${proofId}`;
  const secs = PROOF_REUSE_WINDOW_MS / 1000;
  const result = await db.execute(sql`
    INSERT INTO api_rate_limits (key, hits, reset_at)
    VALUES (${key}, 1, NOW() + make_interval(secs => ${secs}))
    ON CONFLICT (key) DO UPDATE SET hits = 1, reset_at = NOW() + make_interval(secs => ${secs})
      WHERE api_rate_limits.reset_at < NOW()
    RETURNING key
  `);
  return result.rows.length === 1;
}
