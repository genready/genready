import { describe, it, expect, vi, beforeEach } from 'vitest';
import express, { type RequestHandler } from 'express';
import request from 'supertest';

const h = vi.hoisted(() => ({
  stores: [] as Array<{ prefix: string; windowMs: number; hits: Map<string, number> }>,
  log: vi.fn(),
  proofKeys: new Set<string>(),
  proofQueries: [] as Array<{ sql: string; params: unknown[] }>,
  proofError: null as Error | null,
}));

vi.mock('../db', async () => {
  // firstUseOfProof runs its own INSERT; this fake keeps the used keys.
  const { PgDialect } = await import('drizzle-orm/pg-core');
  const dialect = new PgDialect();
  return {
    db: {
      execute: async (query: any) => {
        if (h.proofError) throw h.proofError;
        const q = dialect.sqlToQuery(query);
        h.proofQueries.push(q);
        const key = q.params[0] as string;
        if (h.proofKeys.has(key)) return { rows: [] };
        h.proofKeys.add(key);
        return { rows: [{ key }] };
      },
    },
    pool: {},
  };
});
vi.mock('../middleware/pgRateLimitStore', () => ({
  PgRateLimitStore: class {
    prefix: string;
    windowMs = 0;
    hits = new Map<string, number>();
    constructor(prefix: string) {
      this.prefix = prefix;
      h.stores.push(this);
    }
    init(o: { windowMs: number }) {
      this.windowMs = o.windowMs;
    }
    async increment(key: string) {
      const n = (this.hits.get(key) ?? 0) + 1;
      this.hits.set(key, n);
      return { totalHits: n, resetTime: new Date(Date.now() + this.windowMs) };
    }
    async decrement() {}
    async resetKey(key: string) {
      this.hits.delete(key);
    }
  },
}));
vi.mock('../services/securityLogger', () => ({ securityLogger: { log: h.log } }));

import {
  WP_SCAN_GLOBAL_DAILY_LIMIT,
  firstUseOfProof,
  hitAccountHostLimit,
  wpAccountIpLimiter,
  wpAccountNetLimiter,
  wpReadLimiter,
  wpScanGlobalLimiter,
  wpScanHostLimiter,
  wpScanIpLimiter,
  wpScanNetLimiter,
} from '../services/wpOnboarding/limits';
import { logWpAccountOutcome } from '../services/wpOnboarding/audit';

beforeEach(() => {
  h.stores.forEach((s) => s.hits.clear());
  h.proofKeys.clear();
  h.proofQueries.length = 0;
  h.proofError = null;
  vi.clearAllMocks();
});

function appWith(limiter: RequestHandler) {
  const app = express();
  app.set('trust proxy', 'loopback');
  app.use(express.json());
  app.post(
    '/t',
    (req, res, next) => {
      res.locals.wpScan = { host: req.body.host ?? 'example.com' };
      res.locals.wpAccount = { host: req.body.host ?? 'example.com' };
      next();
    },
    limiter,
    (_req, res) => res.json({ ok: true }),
  );
  return app;
}

const send = (
  app: express.Express,
  ip: string,
  body: object = {},
  headers: Record<string, string> = {},
) => request(app).post('/t').set('X-Forwarded-For', ip).set(headers).send(body);

describe('windows', () => {
  it('uses a 24-hour window for the daily limits and 1 minute for reads', () => {
    const windowOf = (prefix: string) => h.stores.find((s) => s.prefix === prefix)!.windowMs;
    expect(windowOf('wpscan-host')).toBe(86_400_000);
    expect(windowOf('wpscan-ip')).toBe(86_400_000);
    expect(windowOf('wpacct-ip')).toBe(86_400_000);
    expect(windowOf('wpacct-host')).toBe(86_400_000);
    expect(windowOf('wpscan-net')).toBe(86_400_000);
    expect(windowOf('wpacct-net')).toBe(86_400_000);
    expect(windowOf('wpscan-all')).toBe(86_400_000);
    expect(windowOf('wpscan-read')).toBe(60_000);
  });
});

describe('IP keys', () => {
  it('counts two IPv6 addresses in one /64 as one caller', async () => {
    const app = appWith(wpAccountIpLimiter);
    for (let i = 1; i <= 5; i++) {
      expect((await send(app, `2001:db8:1:2::${i}`)).status).toBe(200);
    }
    expect((await send(app, '2001:db8:1:2:ffff::9')).status).toBe(429);
    expect((await send(app, '2001:db8:1:3::1')).status).toBe(200);
  });

  it('counts an IPv4-mapped address as the IPv4 address', async () => {
    const app = appWith(wpAccountIpLimiter);
    for (let i = 0; i < 5; i++) expect((await send(app, '203.0.113.7')).status).toBe(200);
    expect((await send(app, '::ffff:203.0.113.7')).status).toBe(429);
  });

  it('ignores a cf-connecting-ip header that the caller sets', async () => {
    const app = appWith(wpAccountIpLimiter);
    for (let i = 1; i <= 5; i++) {
      expect(
        (await send(app, '198.51.100.20', {}, { 'cf-connecting-ip': `192.0.2.${i}` })).status,
      ).toBe(200);
    }
    const sixth = await send(app, '198.51.100.20', {}, { 'cf-connecting-ip': '192.0.2.99' });
    expect(sixth.status).toBe(429);
  });
});

describe('limits', () => {
  it('allows 3 scans a day for each host, then 429 with Retry-After', async () => {
    const app = appWith(wpScanHostLimiter);
    for (let i = 0; i < 3; i++) {
      expect((await send(app, `203.0.113.${i + 1}`, { host: 'one.example' })).status).toBe(200);
    }
    const fourth = await send(app, '203.0.113.50', { host: 'one.example' });
    expect(fourth.status).toBe(429);
    expect(fourth.body.error.code).toBe('RATE_LIMITED');
    expect(Number(fourth.headers['retry-after'])).toBeGreaterThan(0);
    expect(fourth.body.error.details.retryAfterSeconds).toBeLessThanOrEqual(86_400);
    expect((await send(app, '203.0.113.50', { host: 'two.example' })).status).toBe(200);
    // Plan C2 relies on this key: PgRateLimitStore stores it as wpscan-host:one.example.
    expect([...h.stores.find((s) => s.prefix === 'wpscan-host')!.hits.keys()]).toEqual([
      'one.example',
      'two.example',
    ]);
  });

  it('allows 30 scans a day from one IP', async () => {
    const app = appWith(wpScanIpLimiter);
    for (let i = 0; i < 30; i++) expect((await send(app, '203.0.113.9')).status).toBe(200);
    expect((await send(app, '203.0.113.9')).status).toBe(429);
    expect([...h.stores.find((s) => s.prefix === 'wpscan-ip')!.hits.keys()]).toEqual([
      '203.0.113.9',
    ]);
  });

  it('allows 120 reads a minute from one IP', async () => {
    const app = appWith(wpReadLimiter);
    for (let i = 0; i < 120; i++) expect((await send(app, '203.0.113.10')).status).toBe(200);
    const over = await send(app, '203.0.113.10');
    expect(over.status).toBe(429);
    expect(over.body.error.details.retryAfterSeconds).toBeLessThanOrEqual(60);
  });

  it('logs the account limit as RATE_LIMITED with the host and no email', async () => {
    const app = appWith(wpAccountIpLimiter);
    for (let i = 0; i < 6; i++) await send(app, '203.0.113.11', { host: 'site.example' });
    expect(h.log).toHaveBeenCalledTimes(1);
    expect(h.log.mock.calls[0][0]).toMatchObject({
      eventType: 'wp_account_request',
      severity: 'info',
      ipAddress: '203.0.113.11',
      metadata: { outcome: 'RATE_LIMITED', host: 'site.example' },
    });
  });

  it('counts passed proofs for a host with hitAccountHostLimit', async () => {
    for (let i = 0; i < 3; i++)
      expect(await hitAccountHostLimit('h.example')).toEqual({ allowed: true });
    const fourth = await hitAccountHostLimit('h.example');
    expect(fourth.allowed).toBe(false);
    expect((fourth as { resetTime: Date }).resetTime.getTime()).toBeGreaterThan(Date.now());
    expect(await hitAccountHostLimit('other.example')).toEqual({ allowed: true });
  });
});

describe('IPv6 /48 limits', () => {
  const hitsOf = (prefix: string) => [...h.stores.find((s) => s.prefix === prefix)!.hits.keys()];

  it('allows 60 scans a day from one IPv6 /48, over many /64s, then 429', async () => {
    const app = appWith(wpScanNetLimiter);
    for (let i = 0; i < 60; i++) {
      expect((await send(app, `2001:db8:7:${i.toString(16)}::1`)).status).toBe(200);
    }
    const over = await send(app, '2001:db8:7:ffff::1');
    expect(over.status).toBe(429);
    expect(over.body.error.code).toBe('RATE_LIMITED');
    expect(over.body.error.message).toBe(
      'Too many scans from this network today. Try again tomorrow, or create a free account.',
    );
    expect(Number(over.headers['retry-after'])).toBeGreaterThan(0);
    expect((await send(app, '2001:db8:8::1')).status).toBe(200);
    expect(hitsOf('wpscan-net')).toEqual(['2001:db8:7::/48', '2001:db8:8::/48']);
  });

  it('logs one line a window when a /48 reaches the scan limit', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const app = appWith(wpScanNetLimiter);
    for (let i = 0; i < 62; i++) await send(app, `2001:db8:b:${i.toString(16)}::1`);
    const lines = warn.mock.calls.filter((c) => c[0] === '[wp] /48 scan limit reached');
    expect(lines).toEqual([['[wp] /48 scan limit reached', '2001:db8:b::/48']]);
    warn.mockRestore();
  });

  it('logs one line a window when a /48 reaches the account limit', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const app = appWith(wpAccountNetLimiter);
    for (let i = 0; i < 12; i++) await send(app, `2001:db8:c:${i}::1`);
    const lines = warn.mock.calls.filter((c) => c[0] === '[wp] /48 account limit reached');
    expect(lines).toEqual([['[wp] /48 account limit reached', '2001:db8:c::/48']]);
    warn.mockRestore();
  });

  it('sends no RateLimit headers from the global cap', async () => {
    const res = await send(appWith(wpScanGlobalLimiter), '203.0.113.32');
    expect(res.status).toBe(200);
    expect(res.headers['ratelimit-limit']).toBeUndefined();
  });

  it('skips IPv4 and IPv4-mapped callers, so IPv4 keeps the /32 limit only', async () => {
    const app = appWith(wpScanNetLimiter);
    for (let i = 0; i < 70; i++) expect((await send(app, '203.0.113.30')).status).toBe(200);
    expect((await send(app, '::ffff:203.0.113.30')).status).toBe(200);
    expect(hitsOf('wpscan-net')).toEqual([]);
  });

  it('allows 10 account requests a day from one IPv6 /48, then 429 with the audit entry', async () => {
    const app = appWith(wpAccountNetLimiter);
    for (let i = 0; i < 10; i++) {
      expect((await send(app, `2001:db8:9:${i}::1`, { host: 'net.example' })).status).toBe(200);
    }
    const over = await send(app, '2001:db8:9:99::1', { host: 'net.example' });
    expect(over.status).toBe(429);
    expect(over.body.error.message).toBe('Too many account requests today. Try again tomorrow.');
    expect(h.log).toHaveBeenCalledTimes(1);
    expect(h.log.mock.calls[0][0]).toMatchObject({
      eventType: 'wp_account_request',
      metadata: { outcome: 'RATE_LIMITED', host: 'net.example' },
    });
    expect(hitsOf('wpacct-net')).toEqual(['2001:db8:9::/48']);
  });

  it('skips IPv4 callers for the account /48 limit', async () => {
    const app = appWith(wpAccountNetLimiter);
    for (let i = 0; i < 12; i++) expect((await send(app, '203.0.113.31')).status).toBe(200);
    expect(hitsOf('wpacct-net')).toEqual([]);
  });
});

describe('global scan cap', () => {
  it('allows 1000 anonymous scans a day in total, then 429 with Retry-After', async () => {
    expect(WP_SCAN_GLOBAL_DAILY_LIMIT).toBe(1000);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const app = appWith(wpScanGlobalLimiter);
    for (let i = 0; i < 1000; i++) {
      const ip = `10.${(i >> 8) & 255}.${i & 255}.1`;
      expect((await send(app, ip)).status).toBe(200);
    }
    const over = await send(app, '198.51.100.200');
    expect(over.status).toBe(429);
    expect(over.body.error.code).toBe('RATE_LIMITED');
    expect(over.body.error.message).toBe(
      'Too many free scans today. Try again tomorrow, or create a free account.',
    );
    expect(Number(over.headers['retry-after'])).toBeGreaterThan(0);
    expect(over.body.error.details.retryAfterSeconds).toBeLessThanOrEqual(86_400);
    expect((await send(app, '2001:db8:a::1')).status).toBe(429);
    // One fixed key for every caller, and one log line for the window.
    expect([...h.stores.find((s) => s.prefix === 'wpscan-all')!.hits.keys()]).toHaveLength(1);
    const capLines = warn.mock.calls.filter((c) => c[0] === '[wp] global scan cap reached');
    expect(capLines).toHaveLength(1);
    warn.mockRestore();
  });
});

describe('proof single use', () => {
  it('a proof ID works once', async () => {
    const id = '0123456789abcdef0123456789abcdef';
    expect(await firstUseOfProof(id)).toBe(true);
    expect(await firstUseOfProof(id)).toBe(false);
    expect(await firstUseOfProof('fedcba9876543210fedcba9876543210')).toBe(true);
  });

  it('keeps the key wpproof:<proofId> for 10 minutes in its own query', async () => {
    await firstUseOfProof('0123456789abcdef0123456789abcdef');
    const [q] = h.proofQueries;
    expect(q.params).toEqual(['wpproof:0123456789abcdef0123456789abcdef', 600, 600]);
    expect(q.sql).toMatch(/INSERT INTO api_rate_limits/);
    expect(q.sql).toMatch(/WHERE api_rate_limits\.reset_at < NOW\(\)/);
    expect(q.sql).toMatch(/RETURNING key/);
  });

  it('fails closed: a database error throws, it never says first use', async () => {
    h.proofError = new Error('connection lost');
    await expect(firstUseOfProof('0123456789abcdef0123456789abcdef')).rejects.toThrow(
      'connection lost',
    );
  });
});

describe('logWpAccountOutcome', () => {
  it('writes the outcome, the IP and the host, never the email', () => {
    const req = {
      ip: '203.0.113.12',
      method: 'POST',
      originalUrl: '/api/v1/wp/accounts',
      body: { email: 'owner@example.com' },
    } as any;
    logWpAccountOutcome(req, 'example.com', 'CREATED');
    expect(h.log).toHaveBeenCalledWith({
      eventType: 'wp_account_request',
      severity: 'info',
      ipAddress: '203.0.113.12',
      requestMethod: 'POST',
      requestPath: '/api/v1/wp/accounts',
      metadata: { outcome: 'CREATED', host: 'example.com' },
    });
    expect(JSON.stringify(h.log.mock.calls)).not.toContain('owner@example.com');
  });
});
