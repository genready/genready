import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import request from 'supertest';
import { createHash } from 'node:crypto';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const h = vi.hoisted(() => ({
  stores: [] as Array<{ prefix: string; hits: Map<string, number> }>,
  rows: new Map<string, { report: Record<string, unknown>; tokenHash: string; createdAt: Date }>(),
  inserted: [] as Array<Record<string, unknown>>,
  validateURL: vi.fn(),
  startAnalysisWorker: vi.fn(),
  insertAnonymousScan: vi.fn(),
  loadAnonymousScanReport: vi.fn(),
  answered: false,
}));

vi.mock('../db', () => ({ db: {}, pool: {} }));
vi.mock('../middleware/pgRateLimitStore', () => ({
  PgRateLimitStore: class {
    hits = new Map<string, number>();
    windowMs = 0;
    constructor(public prefix: string) {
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
vi.mock('../services/securityLogger', () => ({ securityLogger: { log: vi.fn() } }));
vi.mock('../workers/analysisWorker', () => ({ startAnalysisWorker: h.startAnalysisWorker }));
// Records that the route answered, so a test can see what runs after the answer.
vi.mock('../utils/apiResponse', async () => {
  const actual =
    await vi.importActual<typeof import('../utils/apiResponse')>('../utils/apiResponse');
  return {
    ...actual,
    apiResponse: (...args: Parameters<typeof actual.apiResponse>) => {
      h.answered = true;
      return actual.apiResponse(...args);
    },
  };
});
vi.mock('../utils/urlSecurity', () => ({ validateURL: h.validateURL }));
vi.mock('../services/emailNotifications', () => ({ sendSetPasswordEmail: vi.fn() }));
vi.mock('../routes/oauth', () => ({ issuerUrl: () => 'https://genready.ai' }));
vi.mock('../utils/apiResponseTransformer', () => ({
  transformReportForApi: (r: any) => ({
    id: r.id,
    url: r.url,
    scores: { overall: 72 },
    recommendations: [{ title: 'Add a summary' }],
    fixChecklist: { items: [] },
    findings: [],
  }),
}));
// An in-memory store that keeps the two rules of the real SQL: the 30-day
// cutoff and "nobody owns the report".
vi.mock('../services/wpOnboarding/anonymousScanStore', async () => {
  const actual = await vi.importActual<
    typeof import('../services/wpOnboarding/anonymousScanStore')
  >('../services/wpOnboarding/anonymousScanStore');
  return {
    ANON_SCAN_TTL_MS: actual.ANON_SCAN_TTL_MS,
    scanTokenCutoff: actual.scanTokenCutoff,
    insertAnonymousScan: h.insertAnonymousScan,
    findAnonymousScanTokenHash: async (scanId: string, cutoff: Date) =>
      liveRow(scanId, cutoff)?.tokenHash ?? null,
    loadAnonymousScanReport: h.loadAnonymousScanReport,
  };
});

function liveRow(scanId: string, cutoff: Date) {
  const row = h.rows.get(scanId);
  if (!row || row.createdAt <= cutoff || row.report.userId !== null) return null;
  return row;
}

function insertInMemory(scan: Record<string, unknown>): Promise<string> {
  const id = `00000000-0000-4000-8000-${String(h.inserted.length + 1).padStart(12, '0')}`;
  h.inserted.push(scan);
  h.rows.set(id, {
    report: {
      id,
      userId: null,
      sessionId: null,
      url: scan.url,
      status: 'queued',
      finalScores: null,
    },
    tokenHash: scan.tokenHash as string,
    createdAt: new Date(),
  });
  return Promise.resolve(id);
}

import { wpTestApp } from './helpers/wpTestApp';

const body = (host = 'example.com', path = '/pricing/') => ({
  siteUrl: `https://${host}/`,
  pageUrl: `https://${host}${path}`,
  pluginVersion: '1.0.0',
});

async function post(payload: object, ip = '203.0.113.10') {
  return request(await wpTestApp())
    .post('/api/v1/wp/scans')
    .set('X-Forwarded-For', ip)
    .send(payload);
}

async function startScan(host: string): Promise<{ id: string; token: string }> {
  const res = await post(body(host));
  expect(res.status).toBe(202);
  return { id: res.body.data.scanId, token: res.body.data.scanToken };
}

async function read(id: string, auth?: string, ip = '198.51.100.7') {
  const req = request(await wpTestApp())
    .get(`/api/v1/wp/scans/${id}`)
    .set('X-Forwarded-For', ip);
  return auth ? req.set('Authorization', auth) : req;
}

beforeEach(() => {
  vi.stubEnv('WP_ANON_ONBOARDING', '1');
  h.stores.forEach((s) => s.hits.clear());
  h.answered = false;
  h.rows.clear();
  h.inserted.length = 0;
  vi.clearAllMocks();
  h.insertAnonymousScan.mockImplementation(insertInMemory);
  h.loadAnonymousScanReport.mockImplementation(
    async (scanId: string, cutoff: Date) => liveRow(scanId, cutoff)?.report ?? null,
  );
  h.validateURL.mockImplementation(async (url: string) =>
    /\/\/10\./.test(url)
      ? { isValid: false, error: 'Private IP addresses are not allowed' }
      : { isValid: true, sanitizedUrl: url },
  );
});
afterEach(() => {
  vi.unstubAllEnvs();
});

describe('POST /api/v1/wp/scans', () => {
  it('starts a scan and answers 202 with the scan ID and a 43-character token', async () => {
    const res = await post(body());
    expect(res.status).toBe(202);
    expect(res.body.data.scanId).toMatch(UUID);
    expect(res.body.data.scanToken).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(res.body.meta.requestId).toMatch(/^req_/);
    expect(h.startAnalysisWorker).toHaveBeenCalledWith(res.body.data.scanId);
  });

  it('answers 202 and logs the error when the worker fails to start', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      let answeredFirst = false;
      h.startAnalysisWorker.mockImplementationOnce(async () => {
        answeredFirst = h.answered;
        throw new Error('queue down');
      });
      const res = await post(body());
      expect(res.status).toBe(202);
      await vi.waitFor(() => expect(error).toHaveBeenCalledTimes(1));
      expect(JSON.stringify(error.mock.calls)).toContain('queue down');
      expect(answeredFirst).toBe(true);
    } finally {
      error.mockRestore();
    }
  });

  it('answers 202 and logs the error when the worker throws before it returns a promise', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      h.startAnalysisWorker.mockImplementationOnce(() => {
        throw new Error('sync boom');
      });
      const res = await post(body());
      expect(res.status).toBe(202);
      await vi.waitFor(() => expect(error).toHaveBeenCalledTimes(1));
      const printed = JSON.stringify(error.mock.calls);
      expect(printed).toContain('failed to start');
      expect(printed).toContain('sync boom');
    } finally {
      error.mockRestore();
    }
  });

  it('stores the hash of the token and never the token', async () => {
    const res = await post(body());
    const token = res.body.data.scanToken;
    expect(h.inserted[0]).toEqual({
      url: 'https://example.com/pricing/',
      host: 'example.com',
      pluginVersion: '1.0.0',
      tokenHash: createHash('sha256').update(token).digest('hex'),
    });
    expect(JSON.stringify(h.inserted)).not.toContain(token);
  });

  it('needs no CSRF token and no API key', async () => {
    const res = await request(await wpTestApp())
      .post('/api/v1/wp/scans')
      .set('Cookie', 'sessionId=abc')
      .set('X-Forwarded-For', '203.0.113.30')
      .send(body());
    expect(res.status).toBe(202);
  });

  it('refuses a page on another host with INVALID_URL', async () => {
    const res = await post({ ...body(), pageUrl: 'https://other.com/' });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('INVALID_URL');
    expect(h.inserted).toHaveLength(0);
  });

  it('refuses a siteUrl with no valid host', async () => {
    const res = await post({
      siteUrl: 'http://localhost/',
      pageUrl: 'http://localhost/',
      pluginVersion: '1.0.0',
    });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatchObject({
      code: 'VALIDATION_ERROR',
      message: 'siteUrl must name a valid host',
    });
  });

  it('refuses ftp:// with VALIDATION_ERROR', async () => {
    const res = await post({ ...body(), pageUrl: 'ftp://example.com/file' });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('refuses a private address with the message of the SSRF guard', async () => {
    const res = await post({
      siteUrl: 'http://10.0.0.5/',
      pageUrl: 'http://10.0.0.5/',
      pluginVersion: '1.0.0',
    });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatchObject({
      code: 'INVALID_URL',
      message: 'Private IP addresses are not allowed',
    });
    expect(h.startAnalysisWorker).not.toHaveBeenCalled();
  });

  it('refuses a bad plugin version and a URL over 2048 characters', async () => {
    expect((await post({ ...body(), pluginVersion: '1.0' })).status).toBe(400);
    expect((await post({ ...body(), pluginVersion: `1.0.0${'a'.repeat(28)}` })).status).toBe(400);
    const long = await post({ ...body(), pageUrl: `https://example.com/${'a'.repeat(2048)}` });
    expect(long.status).toBe(400);
    expect(long.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('allows 3 scans a day for one site, then 429 with Retry-After', async () => {
    for (let i = 0; i < 3; i++)
      expect((await post(body('limit.example', `/p${i}/`))).status).toBe(202);
    const fourth = await post(body('limit.example', '/p4/'));
    expect(fourth.status).toBe(429);
    expect(Number(fourth.headers['retry-after'])).toBeGreaterThan(0);
    expect(fourth.body.error.details.retryAfterSeconds).toBeGreaterThan(0);
  });

  it('counts www.example.com and example.com as one site', async () => {
    expect((await post(body('www-test.example'))).status).toBe(202);
    expect((await post(body('www.www-test.example'))).status).toBe(202);
    expect((await post(body('www-test.example', '/b/'))).status).toBe(202);
    expect((await post(body('www.www-test.example', '/c/'))).status).toBe(429);
  });

  it('keys the limits as wpscan-host:<host without www.> and wpscan-ip:<ip>', async () => {
    expect((await post(body('www.Example.com'))).status).toBe(202);
    const keys = (prefix: string) =>
      h.stores.filter((s) => s.prefix === prefix).flatMap((s) => [...s.hits.keys()]);
    expect(keys('wpscan-host')).toEqual(['example.com']);
    expect(keys('wpscan-ip')).toEqual(['203.0.113.10']);
  });

  it('allows 30 scans a day from one IP', async () => {
    for (let i = 0; i < 30; i++) {
      expect((await post(body(`site-${i}.example`), '203.0.113.99')).status).toBe(202);
    }
    expect((await post(body('site-31.example'), '203.0.113.99')).status).toBe(429);
  });

  it('allows 60 scans a day from one IPv6 /48 over many /64s', async () => {
    // 3 /64s, 20 scans each: under the 30 of one /64, over the 60 of the /48.
    for (let i = 0; i < 60; i++) {
      const ip = `2001:db8:5:${i % 3}::1`;
      expect((await post(body(`v6-${i}.example`), ip)).status).toBe(202);
    }
    const over = await post(body('v6-60.example'), '2001:db8:5:9::1');
    expect(over.status).toBe(429);
    expect(over.body.error.code).toBe('RATE_LIMITED');
    expect((await post(body('v6-61.example'), '2001:db8:6::1')).status).toBe(202);
  });

  it('writes no /48 key for IPv4', async () => {
    expect((await post(body('v4.example'), '203.0.113.98')).status).toBe(202);
    const keys = h.stores
      .filter((s) => s.prefix === 'wpscan-net')
      .flatMap((s) => [...s.hits.keys()]);
    expect(keys).toEqual([]);
  });

  it('shows the host limit in the RateLimit headers of a 202, not the global count', async () => {
    for (const ip of ['203.0.113.96', '2001:db8:2::1']) {
      const res = await post(body(`headers-${ip.length}.example`), ip);
      expect(res.status).toBe(202);
      expect(res.headers['ratelimit-limit']).toBe('3');
      expect(res.headers['ratelimit-remaining']).toBe('2');
    }
  });

  it('counts in the global cap only the scans that passed the other limits', async () => {
    for (let i = 0; i < 4; i++) await post(body('cap.example', `/${i}/`));
    for (let i = 0; i < 31; i++) await post(body(`cap-${i}.example`), '203.0.113.97');
    const all = h.stores.find((s) => s.prefix === 'wpscan-all')!;
    // 3 for cap.example, then 30 from 203.0.113.97: the refused ones are not counted.
    expect([...all.hits.values()]).toEqual([33]);
  });

  it('answers 429 when the global cap is full, and starts no scan', async () => {
    const all = h.stores.find((s) => s.prefix === 'wpscan-all')!;
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect((await post(body('first.example'))).status).toBe(202);
    const [key] = [...all.hits.keys()];
    all.hits.set(key, 1000);
    h.insertAnonymousScan.mockClear();
    const res = await post(body('full.example'));
    expect(res.status).toBe(429);
    expect(res.body.error.message).toBe(
      'Too many free scans today. Try again tomorrow, or create a free account.',
    );
    expect(Number(res.headers['retry-after'])).toBeGreaterThan(0);
    expect(h.validateURL).toHaveBeenCalledTimes(1);
    expect(h.insertAnonymousScan).not.toHaveBeenCalled();
    warn.mockRestore();
  });

  it('counts a scan that the SSRF guard refuses', async () => {
    const priv = {
      siteUrl: 'http://10.0.0.6/',
      pageUrl: 'http://10.0.0.6/',
      pluginVersion: '1.0.0',
    };
    for (let i = 0; i < 3; i++) expect((await post(priv)).status).toBe(400);
    expect((await post(priv)).status).toBe(429);
  });

  it('does not count a malformed request', async () => {
    for (let i = 0; i < 5; i++) await post({ ...body('count.example'), pageUrl: 'ftp://x' });
    for (let i = 0; i < 3; i++)
      expect((await post(body('count.example', `/${i}/`))).status).toBe(202);
  });

  it('answers 503 to a valid request when the switch is off, and does no work', async () => {
    vi.stubEnv('WP_ANON_ONBOARDING', undefined);
    const res = await post(body());
    expect(res.status).toBe(503);
    expect(res.body.error).toEqual({
      code: 'WP_ONBOARDING_OFF',
      message:
        'Scans from the WordPress plugin without an account are off for now. Connect with a GenReady account.',
    });
    expect(h.validateURL).not.toHaveBeenCalled();
    expect(h.insertAnonymousScan).not.toHaveBeenCalled();
    expect(h.startAnalysisWorker).not.toHaveBeenCalled();
    // The switch answered before the limits: a scan right after it still passes.
    vi.stubEnv('WP_ANON_ONBOARDING', '1');
    for (let i = 0; i < 3; i++)
      expect((await post(body('example.com', `/${i}/`))).status).toBe(202);
  });
});

describe('GET /api/v1/wp/scans/:scanId', () => {
  it('gives a complete scan with the Free gate and aiView', async () => {
    const { id, token } = await startScan('done.example');
    Object.assign(h.rows.get(id)!.report, {
      status: 'complete',
      screenshotUrl: '/uploads/screenshots/a.png',
      markdownContent: '# Pricing',
    });
    const res = await read(id, `Bearer ${token}`);
    expect(res.status).toBe(200);
    expect(res.body.data.locked).toEqual(
      expect.arrayContaining(['recommendations', 'fixChecklist']),
    );
    expect(res.body.data.fixChecklist).toBeNull();
    expect(res.body.data.recommendations).toEqual([]);
    expect(res.body.data.aiView).toMatchObject({
      screenshotUrl: 'https://genready.ai/uploads/screenshots/a.png',
      markdown: '# Pricing',
    });
  });

  it('answers 202 while the scan runs', async () => {
    const { id, token } = await startScan('run.example');
    expect((await read(id, `Bearer ${token}`)).body.data).toEqual({
      reportId: id,
      status: 'queued',
    });
    h.rows.get(id)!.report.status = 'processing';
    const res = await read(id, `Bearer ${token}`);
    expect(res.status).toBe(202);
    expect(res.body.data).toEqual({ reportId: id, status: 'analyzing' });
  });

  it('answers 422 when the scan failed or was cancelled', async () => {
    const failed = await startScan('fail.example');
    Object.assign(h.rows.get(failed.id)!.report, {
      status: 'failed',
      errorMessage: 'The site did not answer.\n\nWhat you can try:\n- Check the address',
    });
    const res = await read(failed.id, `Bearer ${failed.token}`);
    expect(res.status).toBe(422);
    expect(res.body.error).toEqual({
      code: 'ANALYSIS_FAILED',
      message: 'The site did not answer.',
      details: { reportId: failed.id, status: 'failed' },
    });
    const cancelled = await startScan('cancel.example');
    h.rows.get(cancelled.id)!.report.status = 'cancelled';
    expect((await read(cancelled.id, `Bearer ${cancelled.token}`)).body.error.code).toBe(
      'ANALYSIS_CANCELLED',
    );
  });

  it('gives the same 404 for every failed look-up', async () => {
    const mine = await startScan('a.example');
    const other = await startScan('b.example');
    const old = await startScan('c.example');
    h.rows.get(old.id)!.createdAt = new Date(Date.now() - 31 * 24 * 60 * 60 * 1000);
    const adopted = await startScan('d.example');
    h.rows.get(adopted.id)!.report.userId = 'user-1';

    const answers = [
      await read('not-a-uuid', `Bearer ${mine.token}`),
      await read(mine.id),
      await read(mine.id, `Bearer ${other.token}`),
      await read('11111111-1111-4111-8111-111111111111', `Bearer ${mine.token}`),
      await read(old.id, `Bearer ${old.token}`),
      await read(adopted.id, `Bearer ${adopted.token}`),
    ];
    for (const a of answers) expect(a.status).toBe(404);
    // A failed look-up never loads a report: the token check comes first.
    expect(h.loadAnonymousScanReport).not.toHaveBeenCalled();
    expect(answers[0].body.error).toEqual({ code: 'NOT_FOUND', message: 'Scan not found' });
    const withoutMeta = answers.map((a) => JSON.stringify({ ...a.body, meta: null }));
    expect(new Set(withoutMeta).size).toBe(1);
  });

  it('accepts the Bearer scheme in any letter case', async () => {
    const { id, token } = await startScan('case.example');
    expect((await read(id, `bearer ${token}`)).status).toBe(202);
  });

  it('never reads the token from the address', async () => {
    const { id, token } = await startScan('query.example');
    expect((await read(`${id}?token=${token}`)).status).toBe(404);
  });

  it('allows 120 reads a minute from one IP', async () => {
    const { id, token } = await startScan('poll.example');
    const app = await wpTestApp();
    for (let i = 0; i < 120; i++) {
      const r = await request(app)
        .get(`/api/v1/wp/scans/${id}`)
        .set('X-Forwarded-For', '198.51.100.50')
        .set('Authorization', `Bearer ${token}`);
      expect(r.status).toBe(202);
    }
    const over = await request(app)
      .get(`/api/v1/wp/scans/${id}`)
      .set('X-Forwarded-For', '198.51.100.50')
      .set('Authorization', `Bearer ${token}`);
    expect(over.status).toBe(429);
  });
});
