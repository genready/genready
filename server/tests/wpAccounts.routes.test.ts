import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import request from 'supertest';
import { createHash } from 'node:crypto';

const DOMAIN_ID = '44444444-4444-4444-8444-444444444444';
const REPORT_ID = '55555555-5555-4555-8555-555555555555';

const h = vi.hoisted(() => ({
  stores: [] as Array<{ hits: Map<string, number> }>,
  emails: new Set<string>(),
  hosts: new Set<string>(),
  created: [] as Array<Record<string, unknown>>,
  checkProof: vi.fn(),
  sendEmail: vi.fn(),
  log: vi.fn(),
  createAccount: vi.fn(),
  proofKeys: new Set<string>(),
  proofQueries: [] as Array<{ sql: string; params: unknown[] }>,
  proofError: null as Error | null,
  recordSignup: vi.fn(),
}));
vi.mock('../services/signupAttribution', () => ({ recordSignup: h.recordSignup }));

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
    hits = new Map<string, number>();
    windowMs = 0;
    constructor() {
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
vi.mock('../workers/analysisWorker', () => ({ startAnalysisWorker: vi.fn() }));
vi.mock('../services/emailNotifications', () => ({ sendSetPasswordEmail: h.sendEmail }));
vi.mock('../routes/oauth', () => ({ issuerUrl: () => 'https://genready.ai' }));
vi.mock('../services/wpOnboarding/proof', () => ({ checkProof: h.checkProof }));
vi.mock('../services/wpOnboarding/accounts', async () => {
  const actual = await vi.importActual<typeof import('../services/wpOnboarding/accounts')>(
    '../services/wpOnboarding/accounts',
  );
  return {
    setPasswordLink: actual.setPasswordLink,
    emailHasAccount: async (email: string) => h.emails.has(email),
    createWordpressAccount: h.createAccount,
  };
});
vi.mock('../services/domainService', async () => {
  const actual = await vi.importActual<typeof import('../services/domainService')>(
    '../services/domainService',
  );
  return {
    normalizeHostname: actual.normalizeHostname,
    verifiedHolderOf: async (host: string) => (h.hosts.has(host) ? 'someone-else' : null),
  };
});

import { wpTestApp } from './helpers/wpTestApp';

const TOKEN = 'T'.repeat(43);
let proofCounter = 0;
const proofId = () => (++proofCounter).toString(16).padStart(32, '0');
const body = (over: Record<string, unknown> = {}) => ({
  email: 'owner@example.com',
  siteUrl: 'https://example.com/',
  proofId: proofId(),
  proofHash: 'a'.repeat(64),
  scanTokens: [TOKEN],
  ...over,
});

async function post(payload: object, ip = '203.0.113.20') {
  return request(await wpTestApp())
    .post('/api/v1/wp/accounts')
    .set('X-Forwarded-For', ip)
    .set('User-Agent', 'GenReady-WordPress/1.0.0; WordPress/6.8')
    .send(payload);
}

beforeEach(() => {
  vi.stubEnv('WP_ANON_ONBOARDING', '1');
  vi.stubEnv('APP_BASE_URL', 'https://genready.ai');
  h.stores.forEach((s) => s.hits.clear());
  h.proofKeys.clear();
  h.proofQueries.length = 0;
  h.proofError = null;
  h.emails.clear();
  h.hosts.clear();
  h.created.length = 0;
  vi.clearAllMocks();
  h.checkProof.mockResolvedValue({ ok: true });
  h.sendEmail.mockResolvedValue(undefined);
  // An in-memory transaction with the two unique rules of the real tables.
  h.createAccount.mockImplementation(async (input: { email: string; host: string }) => {
    await new Promise((r) => setTimeout(r, 5));
    if (h.emails.has(input.email)) return { ok: false, reason: 'account_exists' };
    if (h.hosts.has(input.host)) return { ok: false, reason: 'verified_elsewhere' };
    h.emails.add(input.email);
    h.hosts.add(input.host);
    h.created.push(input);
    return {
      ok: true,
      userId: 'user-new',
      apiKey: `gr_live_${'k'.repeat(40)}`,
      domainId: DOMAIN_ID,
      verificationToken: 'v'.repeat(48),
      adoptedScanIds: [REPORT_ID],
      resetToken: 'r'.repeat(64),
    };
  });
});
afterEach(() => {
  vi.unstubAllEnvs();
});

describe('POST /api/v1/wp/accounts, success', () => {
  it('answers 201 with the key, the domain, the tag token and the adopted scans', async () => {
    const res = await post(body());
    expect(res.status).toBe(201);
    expect(res.body.data).toEqual({
      apiKey: `gr_live_${'k'.repeat(40)}`,
      domainId: DOMAIN_ID,
      verificationToken: 'v'.repeat(48),
      adoptedScanIds: [REPORT_ID],
    });
  });

  it('records the signup under the wordpress-plugin source', async () => {
    await post(body());
    expect(h.recordSignup).toHaveBeenCalledWith({
      userId: 'user-new',
      method: 'wordpress',
      utm: { utm_source: 'wordpress-plugin' },
    });
  });

  it('passes the host, the plugin version and the token hashes to the transaction', async () => {
    await post(body({ email: '  Owner@Example.com ', siteUrl: 'https://www.example.com/blog/' }));
    expect(h.createAccount).toHaveBeenCalledWith({
      email: 'owner@example.com',
      host: 'example.com',
      pluginVersion: '1.0.0',
      tokenHashes: [createHash('sha256').update(TOKEN).digest('hex')],
    });
  });

  it('asks the proof at the exact site address', async () => {
    const payload = body({ siteUrl: 'https://www.example.com/' });
    await post(payload);
    expect(h.checkProof).toHaveBeenCalledWith({
      siteUrl: 'https://www.example.com/',
      proofId: payload.proofId,
      proofHash: 'a'.repeat(64),
    });
  });

  it('sends one set-password email after the answer', async () => {
    await post(body());
    await vi.waitFor(() => expect(h.sendEmail).toHaveBeenCalledTimes(1));
    expect(h.sendEmail).toHaveBeenCalledWith({
      to: 'owner@example.com',
      host: 'example.com',
      link: `https://genready.ai/reset-password?token=${'r'.repeat(64)}&set=1`,
    });
  });

  it('keeps the account when the email fails, and logs the failure', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    h.sendEmail.mockRejectedValueOnce(new Error('Resend API error (500)'));
    const res = await post(body());
    expect(res.status).toBe(201);
    await vi.waitFor(() => expect(error).toHaveBeenCalled());
    error.mockRestore();
  });

  it('writes one security log entry with the outcome, the IP and the host, never the email', async () => {
    await post(body());
    expect(h.log).toHaveBeenCalledTimes(1);
    expect(h.log.mock.calls[0][0]).toMatchObject({
      eventType: 'wp_account_request',
      ipAddress: '203.0.113.20',
      metadata: { outcome: 'CREATED', host: 'example.com' },
    });
    expect(JSON.stringify(h.log.mock.calls)).not.toContain('owner@example.com');
  });

  it('needs no CSRF token', async () => {
    const res = await request(await wpTestApp())
      .post('/api/v1/wp/accounts')
      .set('Cookie', 'sessionId=abc')
      .set('X-Forwarded-For', '203.0.113.21')
      .send(body());
    expect(res.status).toBe(201);
  });
});

describe('POST /api/v1/wp/accounts, refusals', () => {
  it('refuses an email that has an account, also in other letter case, and sends nothing', async () => {
    h.emails.add('owner@example.com');
    const res = await post(body({ email: 'OWNER@example.com' }));
    expect(res.status).toBe(409);
    expect(res.body.error).toMatchObject({
      code: 'ACCOUNT_EXISTS',
      message: 'An account with this email already exists. Sign in to connect the site.',
    });
    expect(h.createAccount).not.toHaveBeenCalled();
    expect(h.sendEmail).not.toHaveBeenCalled();
  });

  it('refuses a host that another account verified', async () => {
    h.hosts.add('example.com');
    const res = await post(body());
    expect(res.status).toBe(409);
    expect(res.body.error).toMatchObject({
      code: 'VERIFIED_ELSEWHERE',
      message: 'This site is connected to another GenReady account.',
    });
    expect(h.createAccount).not.toHaveBeenCalled();
  });

  it('answers PROOF_FAILED with the reason and creates nothing', async () => {
    for (const reason of [
      'not_https',
      'not_found',
      'mismatch',
      'timeout',
      'bad_answer',
      'redirect',
      'unreachable',
    ]) {
      h.checkProof.mockResolvedValueOnce({ ok: false, reason });
      const res = await post(body(), `198.51.100.${proofCounter}`);
      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe('PROOF_FAILED');
      expect(res.body.error.details).toEqual({ reason });
    }
    expect(h.createAccount).not.toHaveBeenCalled();
    expect(h.sendEmail).not.toHaveBeenCalled();
  });

  it('refuses a proof ID that was already used, without a fetch', async () => {
    const payload = body();
    h.checkProof.mockResolvedValueOnce({ ok: false, reason: 'mismatch' });
    expect((await post(payload)).status).toBe(409);
    const again = await post(payload);
    expect(again.status).toBe(409);
    expect(again.body.error.details).toEqual({ reason: 'not_found' });
    expect(h.checkProof).toHaveBeenCalledTimes(1);
  });

  it('refuses the proof without a fetch when the single-use check fails', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      h.proofError = new Error('connection lost');
      const res = await post(body());
      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe('PROOF_FAILED');
      expect(res.body.error.details).toEqual({ reason: 'not_found' });
      expect(h.checkProof).not.toHaveBeenCalled();
      expect(h.createAccount).not.toHaveBeenCalled();
      const outcomes = h.log.mock.calls.map(
        (c) => (c[0] as { metadata: { outcome: string } }).metadata.outcome,
      );
      expect(outcomes).toEqual(['PROOF_FAILED']);
    } finally {
      error.mockRestore();
    }
  });

  it('refuses 11 scan tokens, a bad proof ID and a bad email with 400', async () => {
    expect((await post(body({ scanTokens: Array(11).fill(TOKEN) }))).status).toBe(400);
    expect((await post(body({ proofId: 'XYZ' }))).status).toBe(400);
    const bad = await post(body({ email: 'not-an-email' }));
    expect(bad.status).toBe(400);
    expect(bad.body.error.code).toBe('VALIDATION_ERROR');
    expect(bad.body.error.details.issues[0].field).toBe('email');
    expect(h.checkProof).not.toHaveBeenCalled();
  });
});

describe('POST /api/v1/wp/accounts, races and limits', () => {
  it('a double click makes one account and one email', async () => {
    const [a, b] = await Promise.all([post(body()), post(body())]);
    expect([a.status, b.status].sort()).toEqual([201, 409]);
    expect([a, b].find((r) => r.status === 409)!.body.error.code).toBe('ACCOUNT_EXISTS');
    expect(h.created).toHaveLength(1);
    await vi.waitFor(() => expect(h.sendEmail).toHaveBeenCalledTimes(1));
  });

  it('gives VERIFIED_ELSEWHERE to the second email for the same host, and no second user', async () => {
    const [a, b] = await Promise.all([
      post(body({ email: 'a@example.com' })),
      post(body({ email: 'b@example.com' })),
    ]);
    expect([a.status, b.status].sort()).toEqual([201, 409]);
    expect([a, b].find((r) => r.status === 409)!.body.error.code).toBe('VERIFIED_ELSEWHERE');
    expect(h.created).toHaveLength(1);
  });

  it('allows 5 valid requests a day from one IP, and does not count bad bodies', async () => {
    for (let i = 0; i < 3; i++)
      expect((await post({ email: 'x' }, '203.0.113.40')).status).toBe(400);
    h.checkProof.mockResolvedValue({ ok: false, reason: 'not_found' });
    for (let i = 0; i < 5; i++) expect((await post(body(), '203.0.113.40')).status).toBe(409);
    const sixth = await post(body(), '203.0.113.40');
    expect(sixth.status).toBe(429);
    expect(sixth.body.error.code).toBe('RATE_LIMITED');
    expect(Number(sixth.headers['retry-after'])).toBeGreaterThan(0);
  });

  it('allows 10 requests a day from one IPv6 /48 over many /64s', async () => {
    h.checkProof.mockResolvedValue({ ok: false, reason: 'not_found' });
    for (let i = 0; i < 10; i++)
      expect((await post(body(), `2001:db8:4:${i % 3}::1`)).status).toBe(409);
    const over = await post(body(), '2001:db8:4:9::1');
    expect(over.status).toBe(429);
    expect(over.body.error.code).toBe('RATE_LIMITED');
    expect(h.checkProof).toHaveBeenCalledTimes(10);
    expect((await post(body(), '2001:db8:3::1')).status).toBe(409);
  });

  it('counts only passed proofs toward the 3 a day of a host', async () => {
    h.checkProof.mockResolvedValue({ ok: false, reason: 'mismatch' });
    for (let i = 0; i < 4; i++)
      expect((await post(body(), `198.51.100.${60 + i}`)).status).toBe(409);
    h.checkProof.mockResolvedValue({ ok: true });
    expect((await post(body({ email: 'first@example.com' }), '198.51.100.70')).status).toBe(201);
    expect(
      (await post(body({ email: 'second@example.com' }), '198.51.100.71')).body.error.code,
    ).toBe('VERIFIED_ELSEWHERE');
    expect(
      (await post(body({ email: 'third@example.com' }), '198.51.100.72')).body.error.code,
    ).toBe('VERIFIED_ELSEWHERE');
    const fourth = await post(body({ email: 'fourth@example.com' }), '198.51.100.73');
    expect(fourth.status).toBe(429);
    expect(fourth.body.error.details.retryAfterSeconds).toBeGreaterThan(0);
    // The host-limit 429 writes its own audit entry, with the host.
    expect(h.log).toHaveBeenLastCalledWith(
      expect.objectContaining({
        ipAddress: '198.51.100.73',
        metadata: { outcome: 'RATE_LIMITED', host: 'example.com' },
      }),
    );
  });

  it('answers 503 when the switch is off, before the proof', async () => {
    vi.stubEnv('WP_ANON_ONBOARDING', undefined);
    expect((await post(body())).status).toBe(503);
    expect(h.checkProof).not.toHaveBeenCalled();
  });
});

describe('POST /api/v1/wp/accounts, audit and logs', () => {
  const outcomes = () =>
    h.log.mock.calls.map((c) => (c[0] as { metadata: { outcome: string } }).metadata.outcome);

  it('writes exactly one audit entry on each refusal path, also a 429', async () => {
    h.checkProof.mockResolvedValueOnce({ ok: false, reason: 'mismatch' });
    await post(body(), '198.51.100.90');
    h.emails.add('owner@example.com');
    await post(body(), '198.51.100.91');
    h.emails.clear();
    h.hosts.add('example.com');
    await post(body({ email: 'other@example.com' }), '198.51.100.92');
    for (let i = 0; i < 6; i++) await post({ ...body(), proofHash: 'z' }, '198.51.100.93');
    expect(outcomes()).toEqual(['PROOF_FAILED', 'ACCOUNT_EXISTS', 'VERIFIED_ELSEWHERE']);
    h.checkProof.mockResolvedValue({ ok: false, reason: 'not_found' });
    for (let i = 0; i < 6; i++) await post(body(), '198.51.100.94');
    expect(outcomes().slice(3)).toEqual([...Array(5).fill('PROOF_FAILED'), 'RATE_LIMITED']);
  });

  it('answers 500 INTERNAL_ERROR with one audit entry when the transaction throws', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    h.createAccount.mockRejectedValueOnce(new Error('connection lost'));
    const res = await post(body());
    expect(res.status).toBe(500);
    expect(res.body.error.code).toBe('INTERNAL_ERROR');
    expect(outcomes()).toEqual(['INTERNAL_ERROR']);
    expect(h.sendEmail).not.toHaveBeenCalled();
    error.mockRestore();
  });

  it('keeps the email and the reset token out of the log when the transaction throws', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const cause = Object.assign(new Error('duplicate key'), { code: '40001' });
      h.createAccount.mockRejectedValueOnce(
        Object.assign(
          new Error(
            `Failed query: insert into "users" ... params: owner@example.com,owner,${'r'.repeat(64)}`,
          ),
          { name: 'DrizzleQueryError', cause },
        ),
      );
      const res = await post(body());
      expect(res.status).toBe(500);
      const printed = JSON.stringify(error.mock.calls);
      expect(printed).toContain('DrizzleQueryError');
      expect(printed).toContain('40001');
      expect(printed).not.toContain('owner@example.com');
      expect(printed).not.toContain('r'.repeat(64));
    } finally {
      error.mockRestore();
    }
  });

  it('keeps the email out of the log when the set-password email fails', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      h.sendEmail.mockRejectedValueOnce(
        new Error('Resend API error (422): {"message":"Invalid `to` field: owner@example.com"}'),
      );
      await post(body());
      await vi.waitFor(() => expect(error).toHaveBeenCalledTimes(1));
      const printed = JSON.stringify(error.mock.calls);
      expect(printed).toContain('422');
      expect(printed).not.toContain('owner@example.com');
    } finally {
      error.mockRestore();
    }
  });

  it('logs the set-password link outside production only, and never the email or the key', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      h.sendEmail.mockRejectedValue(new Error('Resend API error (500)'));
      await post(body());
      await vi.waitFor(() => expect(error).toHaveBeenCalledTimes(1));
      expect(JSON.stringify(log.mock.calls)).toContain('r'.repeat(64));

      log.mockClear();
      error.mockClear();
      vi.stubEnv('NODE_ENV', 'production');
      await post(body({ email: 'prod@example.org', siteUrl: 'https://example.org/' }));
      await vi.waitFor(() => expect(error).toHaveBeenCalledTimes(1));
      expect(log).not.toHaveBeenCalled();
      const printed = JSON.stringify([log.mock.calls, error.mock.calls]);
      expect(printed).not.toContain('prod@example.org');
      expect(printed).not.toContain('k'.repeat(40));
      expect(printed).not.toContain('r'.repeat(64));
    } finally {
      vi.unstubAllEnvs();
      log.mockRestore();
      error.mockRestore();
    }
  });
});
