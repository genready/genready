import { isIPv4, isIPv6 } from 'node:net';
import type { Request, Response } from 'express';
import rateLimit, { ipKeyGenerator, type Options, type RateLimitInfo } from 'express-rate-limit';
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

/** The caller's /48, for the limits that only IPv6 callers get. */
function clientNetKey(req: Request): string {
  return ipKeyGenerator(req.ip ?? 'unknown', 48);
}

/**
 * True for a real IPv6 caller. An IPv4-mapped address (::ffff:203.0.113.7)
 * counts as IPv4: ipKeyGenerator gives the IPv4 address for it.
 */
function isIpv6Caller(req: Request): boolean {
  const ip = req.ip ?? '';
  return isIPv6(ip) && !isIPv4(ipKeyGenerator(ip, 64));
}

interface DailyLimiterExtras {
  onLimit?: (req: Request, res: Response) => void;
  skip?: (req: Request) => boolean;
  /** RateLimit-* headers. The last limiter that sends them wins. */
  standardHeaders?: boolean;
}

function dailyLimiter(
  prefix: string,
  limit: number,
  key: (req: Request, res: Response) => string,
  message: string,
  { onLimit, skip, standardHeaders = true }: DailyLimiterExtras = {},
) {
  return rateLimit({
    windowMs: DAY_MS,
    limit,
    standardHeaders,
    legacyHeaders: false,
    store: new PgRateLimitStore(prefix),
    keyGenerator: (req, res) => key(req, res),
    ...(skip ? { skip: (req: Request) => skip(req) } : {}),
    handler: (req, res) => {
      onLimit?.(req, res);
      apiRateLimited(req, res, message, DAY_MS / 1000);
    },
  });
}

const SCAN_IP_MESSAGE =
  'Too many scans from this network today. Try again tomorrow, or create a free account.';
const ACCOUNT_IP_MESSAGE = 'Too many account requests today. Try again tomorrow.';

/**
 * A console.warn line once a window: on the first refusal, when the count is
 * one over the limit. Later refusals in the window stay quiet.
 */
function warnOnFirstRefusal(limit: number, line: string, withKey: boolean) {
  return (req: Request): void => {
    const info = (req as Request & { rateLimit?: RateLimitInfo }).rateLimit;
    if (info?.used !== limit + 1) return;
    if (withKey) console.warn(line, info.key);
    else console.warn(line);
  };
}

function logAccountRateLimited(req: Request, res: Response): void {
  logWpAccountOutcome(
    req,
    (res.locals.wpAccount as { host?: string } | undefined)?.host ?? null,
    'RATE_LIMITED',
  );
}

/** 30 scans a day from one address (spec D4). Runs after the body check. */
export const wpScanIpLimiter = dailyLimiter(
  'wpscan-ip',
  30,
  (req) => clientIpKey(req),
  SCAN_IP_MESSAGE,
);

/**
 * 60 scans a day from one IPv6 /48. One /48 holds 65,536 /64 keys, so the /64
 * limit alone does not stop one network. IPv4 callers skip it. The log line
 * names the /48, which is not a secret.
 */
export const wpScanNetLimiter = dailyLimiter(
  'wpscan-net',
  60,
  (req) => clientNetKey(req),
  SCAN_IP_MESSAGE,
  {
    skip: (req) => !isIpv6Caller(req),
    onLimit: warnOnFirstRefusal(60, '[wp] /48 scan limit reached', true),
  },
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
  ACCOUNT_IP_MESSAGE,
  { onLimit: logAccountRateLimited },
);

const warnAccountNetLimit = warnOnFirstRefusal(10, '[wp] /48 account limit reached', true);

/** 10 account requests a day from one IPv6 /48. IPv4 callers skip it. */
export const wpAccountNetLimiter = dailyLimiter(
  'wpacct-net',
  10,
  (req) => clientNetKey(req),
  ACCOUNT_IP_MESSAGE,
  {
    onLimit: (req, res) => {
      warnAccountNetLimit(req);
      logAccountRateLimited(req, res);
    },
    skip: (req) => !isIpv6Caller(req),
  },
);

/** Anonymous scans a day from all callers together. */
export const WP_SCAN_GLOBAL_DAILY_LIMIT = 1000;

/**
 * The last limit on POST /wp/scans, so it counts only scans that passed the
 * host, /64 and /48 limits. One key for every caller. No RateLimit-* headers:
 * they would show every caller the global count, and they would hide the
 * headers of the host limit. A refusal still has Retry-After.
 */
export const wpScanGlobalLimiter = dailyLimiter(
  'wpscan-all',
  WP_SCAN_GLOBAL_DAILY_LIMIT,
  () => 'all',
  'Too many free scans today. Try again tomorrow, or create a free account.',
  {
    standardHeaders: false,
    onLimit: warnOnFirstRefusal(WP_SCAN_GLOBAL_DAILY_LIMIT, '[wp] global scan cap reached', false),
  },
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
