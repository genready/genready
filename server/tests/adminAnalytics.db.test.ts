import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import express from 'express';
import request from 'supertest';
import type { Sources } from '@shared/trafficSources';
import type { Overview } from '../services/adminOverview';

/**
 * The SQL of the admin analytics charts, which the mocked route suites cannot
 * prove. Runs only with WP_DB_TESTS=1 against the e2e test database in
 * ~/.genready-e2e-db. Never prints the URL. Every row carries the run ID and
 * goes in afterAll.
 */
const RUN = process.env.WP_DB_TESTS === '1';
const TIMEOUT_MS = 60_000;
const run = randomBytes(4).toString('hex');
const email = `analytics-db-${run}@example.com`;
/** More than any account in the e2e database has, so the user ranks first. */
const SCANS = 30;
const EVENTS = 4;

vi.mock('../auth', () => ({
  optionalAuthenticateToken: (_req: any, _res: any, next: any) => next(),
  authenticateToken: (req: any, _res: any, next: any) => {
    req.user = { id: 'admin', role: 'admin' };
    next();
  },
  requireAdmin: (_req: any, _res: any, next: any) => next(),
}));

describe.skipIf(!RUN)('admin analytics on a real database', { timeout: TIMEOUT_MS }, () => {
  let m: {
    db: (typeof import('../db'))['db'];
    pool: (typeof import('../db'))['pool'];
    sql: (typeof import('drizzle-orm'))['sql'];
    app: express.Express;
  };
  let userId: string;

  beforeAll(async () => {
    const testUrl = readFileSync(join(homedir(), '.genready-e2e-db'), 'utf8').trim();
    if (!testUrl || process.env.DATABASE_URL !== testUrl) {
      throw new Error('Refusing to run: DATABASE_URL is not the e2e test database.');
    }
    const dbModule = await import('../db');
    const { sql } = await import('drizzle-orm');
    const app = express();
    app.use((await import('../routes/analytics')).default);
    m = { db: dbModule.db, pool: dbModule.pool, sql, app };

    const { rows } = await m.db.execute(
      sql`INSERT INTO users (email, name) VALUES (${email}, 'analytics') RETURNING id`,
    );
    userId = (rows[0] as { id: string }).id;
    await m.db.execute(sql`
      INSERT INTO analysis_reports (url, user_id)
      SELECT 'https://example.com/' || g, ${userId} FROM generate_series(1, ${SCANS}) g`);
    await m.db.execute(sql`
      INSERT INTO app_events (user_id, event_type)
      SELECT ${userId}, 'page_view' FROM generate_series(1, ${EVENTS})`);
  }, TIMEOUT_MS);

  afterAll(async () => {
    if (!m) return;
    const { sql } = m;
    await m.db.execute(sql`DELETE FROM app_events WHERE user_id = ${userId}`);
    await m.db.execute(sql`DELETE FROM app_events WHERE session_id LIKE ${`${run}%`}`);
    // Reports cascade with the user.
    await m.db.execute(sql`DELETE FROM users WHERE email = ${email}`);
    await m.pool.end();
  }, TIMEOUT_MS);

  it('has a column for each day, week or month of the period', async () => {
    const overview = async (query: string) =>
      (await request(m.app).get(`/api/admin/analytics/overview?${query}`)).body as Overview;
    const month = await overview('range=30d');
    expect(month.bucket).toBe('day');
    expect(month.accountColumns).toHaveLength(30);
    expect(month.scanColumns).toHaveLength(30);
    expect(month.scanColumns.at(-1)!.date).toBe(new Date().toISOString().slice(0, 10));
    expect(month.scanColumns.at(-1)!.web).toBeGreaterThanOrEqual(SCANS);
    expect((await overview('range=90d')).bucket).toBe('week');
    const all = await overview('range=all&who=all');
    expect(all.scans).toEqual({ now: all.totalScans, before: null });
    expect(all.accounts).toEqual({ now: all.totalAccounts, before: null });
    const sum = (columns: { web: number }[]) => columns.reduce((n, { web }) => n + web, 0);
    expect(sum(all.scanColumns)).toBe(all.scanChannels.web);
    expect(sum(all.accountColumns)).toBe(all.origins.web);
    expect(Object.values(all.scanChannels).reduce((a, b) => a + b, 0)).toBe(all.totalScans);
  });

  it('counts each scan of a power user once, not once per event', async () => {
    const res = await request(m.app).get('/api/admin/analytics/power-users');

    expect(res.status).toBe(200);
    const row = res.body.find((r: { id: string }) => r.id === userId);
    expect(row).toMatchObject({ email, totalScans: SCANS });
    expect(row.lastActive).not.toBeNull();
    const yesterday = await request(m.app).get('/api/admin/analytics/power-users?range=yesterday');
    expect(yesterday.body.map((r: { id: string }) => r.id)).not.toContain(userId);
  });

  it('gives the score of a complete scan in the list of recent scans', async () => {
    const cases: [status: string, finalScores: unknown, score: number | null][] = [
      ['complete', { overall: 72 }, 72],
      ['complete', { overall: 71.6 }, 72],
      // The name in an old report.
      ['complete', { overall_score: 55 }, 55],
      ['complete', { overall: 'high' }, null],
      ['complete', { content: 80 }, null],
      ['complete', null, null],
      ['failed', { overall: 40 }, null],
    ];
    for (const [i, [status, finalScores]] of cases.entries()) {
      await m.db.execute(m.sql`
        UPDATE analysis_reports
        SET status = ${status}, final_scores = ${finalScores && JSON.stringify(finalScores)}::jsonb
        WHERE user_id = ${userId} AND url = ${`https://example.com/${i + 1}`}`);
    }

    const res = await request(m.app).get('/api/admin/analytics/recent-reports?limit=100');

    expect(res.status).toBe(200);
    const scoreOf = (url: string) =>
      res.body.find((r: { url: string; userId: string }) => r.userId === userId && r.url === url)
        ?.overallScore;
    expect(cases.map((_, i) => scoreOf(`https://example.com/${i + 1}`))).toEqual(
      cases.map(([, , score]) => score),
    );
  });

  describe('the funnel of people', () => {
    type Totals = Record<'visitors' | 'scans' | 'reports' | 'gate' | 'signups' | 'paid', number>;
    interface Row {
      type: string;
      traffic: string | null;
      session?: string;
      data?: object;
      user?: string;
      ip?: string;
    }
    const insert = async (...rows: Row[]) => {
      for (const { type, traffic, session = 'a', data = {}, user, ip } of rows) {
        await m.db.execute(m.sql`
          INSERT INTO app_events (event_type, traffic, session_id, event_data, user_id, ip_address)
          VALUES (${type}, ${traffic}, ${`${run}-${session}`}, ${JSON.stringify(data)}::jsonb, ${user ?? null}, ${ip ?? null})`);
      }
    };
    const funnel = async (range = '30d') => {
      const res = await request(m.app).get(`/api/admin/analytics/funnel?range=${range}`);
      expect(res.status).toBe(200);
      return res.body as {
        days: (Totals & { date: string })[];
        totals: Totals;
        visitorsSince: string | null;
      };
    };
    /** What the inserted rows add to the totals and to today. */
    const added = async (...rows: Row[]) => {
      const before = await funnel();
      await insert(...rows);
      const after = await funnel();
      const minus = (a: Totals, b: Totals) =>
        Object.fromEntries(
          (['visitors', 'scans', 'reports', 'gate', 'signups', 'paid'] as const).map((key) => [
            key,
            a[key] - b[key],
          ]),
        );
      const today = minus(after.days.at(-1)!, before.days.at(-1)!);
      expect(minus(after.totals, before.totals)).toEqual(today);
      return today;
    };
    const none = { visitors: 0, scans: 0, reports: 0, gate: 0, signups: 0, paid: 0 };

    it('has 30 days in order, the last one is today (UTC)', async () => {
      const { days } = await funnel();
      expect(days).toHaveLength(30);
      expect(days.map(({ date }) => date)).toEqual(days.map(({ date }) => date).sort());
      expect(days.at(-1)!.date).toBe(new Date().toISOString().slice(0, 10));
    });

    it('has the days of another period, and all days from the first event on', async () => {
      const yesterday = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
      expect((await funnel('yesterday')).days.map(({ date }) => date)).toEqual([yesterday]);
      const all = (await funnel('all')).days;
      expect(all.length).toBeGreaterThan(0);
      expect(all.length).toBeLessThan(5000);
      expect(all.at(-1)!.date).toBe(new Date().toISOString().slice(0, 10));
    });

    it('counts a visitor once a day', async () => {
      const active = { type: 'visitor_active', traffic: 'person', session: 'v1' };
      expect(await added(active, active)).toEqual({ ...none, visitors: 1 });
    });

    // A scraper with the name of a normal browser opens one page and does nothing.
    it('counts no visitor who only opened a page', async () => {
      expect(await added({ type: 'page_view', traffic: 'person', session: 'v0' })).toEqual(none);
    });

    it('says from which day on it knows the visitors, only when that day is in the window', async () => {
      const at = async (days: number) => {
        await m.db.execute(m.sql`
          INSERT INTO app_events (event_type, traffic, session_id, created_at)
          VALUES ('visitor_active', 'bot', ${`${run}-since`}, now() - ${days} * interval '1 day')`);
        return (await funnel()).visitorsSince;
      };
      const day = new Date(Date.now() - 5 * 86_400_000).toISOString().slice(0, 10);
      expect([day, null]).toContain(await at(5));
      expect(await at(40)).toBeNull();
    });

    it('counts no bot, agent, internal browser or row without a label', async () => {
      const rows = ['bot', 'agent', 'internal', null].flatMap((traffic, i) =>
        ['visitor_active', 'scan_started', 'report_viewed'].map((type) => ({
          type,
          traffic,
          session: `x${i}`,
        })),
      );
      expect(await added(...rows)).toEqual(none);
    });

    it('counts the visitors who scan and who open a report', async () => {
      expect(
        await added(
          { type: 'scan_started', traffic: 'person', session: 'v2' },
          { type: 'scan_started', traffic: 'person', session: 'v2' },
          { type: 'report_viewed', traffic: 'person', session: 'v2' },
        ),
      ).toEqual({ ...none, scans: 1, reports: 1 });
    });

    it('counts the visitors who see the sign-up prompt', async () => {
      const gate = (traffic: string) => ({ type: 'signup_gate_shown', traffic, session: 'v3' });
      expect(await added(gate('bot'), gate('person'), gate('person'))).toEqual({
        ...none,
        gate: 1,
      });
    });

    // A sign-up can come from the WordPress plugin or from an agent.
    it('counts each sign-up and paid plan that is not internal', async () => {
      expect(
        await added(
          { type: 'signup', traffic: 'bot' },
          { type: 'signup', traffic: null },
          { type: 'signup', traffic: 'internal' },
          { type: 'plan_started', traffic: 'person' },
          { type: 'plan_started', traffic: 'internal' },
        ),
      ).toEqual({ ...none, signups: 2, paid: 1 });
    });

    describe('the sources', () => {
      const site = `news-${run}.example`;
      const from = (referrer: string, session: string, traffic = 'person') => ({
        type: 'page_view',
        traffic,
        session,
        data: { path: '/', referrer },
      });
      const answer = async (): Promise<Sources> => {
        const res = await request(m.app).get('/api/admin/analytics/sources');
        expect(res.status).toBe(200);
        expect(JSON.stringify(res.body)).not.toMatch(/genready\.ai|accounts\.google/);
        return res.body;
      };
      const sources = async () => (await answer()).sources.filter(({ name }) => name.includes(run));
      /** The numbers of one row before and after the rows. */
      const change = async (pick: (body: Sources) => object | undefined, ...rows: Row[]) => {
        const none = { visitors: 0, scans: 0, signups: 0 };
        const before = { ...none, ...pick(await answer()) };
        await insert(...rows);
        const after = { ...none, ...pick(await answer()) };
        return (['visitors', 'scans', 'signups'] as const).map((key) => after[key] - before[key]);
      };

      const active = (session: string) => ({ type: 'visitor_active', traffic: 'person', session });

      it('have the visitors, their scans and the sign-ups', async () => {
        await insert(
          ...['s1', 's2', 's3', 's4', 's5', `google-${run}`].map(active),
          // Only opened a page.
          from(`https://${site}/y`, 's6'),
          from(`https://www.${site}/x`, 's1'),
          from(`https://${site}/y`, 's1'),
          from(`https://${site}/y`, 's2'),
          from(`https://${site}/y`, 's3', 'bot'),
          from(`https://www2.${site}/y`, 's5'),
          from('https://genready.ai/blog', 's1'),
          from('https://www.genready.ai/blog', 's4'),
          // The way back from the sign-in with Google.
          from('https://accounts.google.com/', `google-${run}`),
          { type: 'scan_started', traffic: 'person', session: 's1' },
          { type: 'scan_started', traffic: 'person', session: 's1' },
          { type: 'scan_started', traffic: 'person', session: 's4' },
          { type: 'signup', traffic: 'person', data: { source: site } },
          { type: 'signup', traffic: 'internal', data: { source: site } },
        );
        expect(await sources()).toEqual([
          { kind: 'site', name: site, visitors: 2, scans: 1, signups: 1 },
          { kind: 'site', name: `www2.${site}`, visitors: 1, scans: 0, signups: 0 },
        ]);
      });

      it('take the campaign before the site', async () => {
        const mail = { utm_source: `mail-${run}` };
        await insert(
          active('u1'),
          active('u2'),
          {
            type: 'page_view',
            traffic: 'person',
            session: 'u1',
            data: { utm: mail, referrer: `https://other-${run}.example/` },
          },
          {
            type: 'page_view',
            traffic: 'bot',
            session: 'u2',
            data: { utm: { utm_source: `spam-${run}` } },
          },
          { type: 'signup', traffic: null, data: { utm: mail, source: `other-${run}.example` } },
        );
        expect(await sources()).toContainEqual({
          kind: 'campaign',
          name: `mail-${run}`,
          visitors: 1,
          scans: 0,
          signups: 1,
        });
        expect(JSON.stringify(await sources())).not.toMatch(/spam|other/);
      });

      it('can be one kind, for the steps, the sources and the countries', async () => {
        const buyer = `source-buyer-${run}@example.com`;
        const { rows } = await m.db.execute(
          m.sql`INSERT INTO users (email, name) VALUES (${buyer}, 'b') RETURNING id`,
        );
        const { id } = rows[0] as { id: string };
        const numbers = async (source: string) => {
          const get = async (name: string) => {
            const res = await request(m.app).get(
              `/api/admin/analytics/${name}?range=today${source && `&source=${source}`}`,
            );
            expect(res.status).toBe(200);
            return res.body;
          };
          const { totals, days } = (await get('funnel')) as { totals: Totals; days: Totals[] };
          expect(days).toHaveLength(1);
          expect(days[0]).toMatchObject(totals);
          const { sources: list, countries } = (await get('sources')) as Sources;
          const sum = (values: { visitors: number }[]) =>
            values.reduce((all, { visitors }) => all + visitors, 0);
          return { ...totals, listed: sum(list), people: sum(countries), kinds: list };
        };
        const all = async () =>
          Promise.all(['', 'social', 'direct', 'ai'].map((source) => numbers(source)));
        const before = await all();
        await insert(
          ...['k1', 'k2', 'k3'].map(active),
          from('https://www.linkedin.com/', 'k1'),
          from('https://chatgpt.com/', 'k2'),
          ...['k1', 'k2', 'k3'].map((session) => ({
            type: 'scan_started',
            traffic: 'person',
            session,
          })),
          { type: 'report_viewed', traffic: 'person', session: 'k1' },
          { type: 'signup_gate_shown', traffic: 'person', session: 'k1' },
          { type: 'signup', traffic: 'person', user: id, data: { source: 'linkedin.com' } },
          // From the payment service: the source is that of the sign-up.
          { type: 'plan_started', traffic: null, user: id },
        );
        const after = await all();
        await m.db.execute(m.sql`DELETE FROM app_events WHERE user_id = ${id}`);
        await m.db.execute(m.sql`DELETE FROM users WHERE id = ${id}`);
        const keys = [
          'visitors',
          'scans',
          'reports',
          'gate',
          'signups',
          'paid',
          'listed',
          'people',
        ] as const;
        expect(after.map((now, i) => keys.map((key) => now[key] - before[i][key]))).toEqual([
          [3, 3, 1, 1, 1, 1, 3, 3],
          [1, 1, 1, 1, 1, 1, 1, 1],
          [1, 1, 0, 0, 0, 0, 1, 1],
          [1, 1, 0, 0, 0, 0, 1, 1],
        ]);
        expect(after[1].kinds.every(({ kind }) => kind === 'social')).toBe(true);
      });

      it('must be one of the list', async () => {
        for (const name of ['funnel', 'sources'])
          expect(
            (await request(m.app).get(`/api/admin/analytics/${name}?source=claude`)).status,
          ).toBe(400);
      });

      it('have one row for all addresses of Google, and one without a source', async () => {
        const named = (name: string) => (body: Sources) =>
          body.sources.find((row) => row.name === name);
        expect(
          await change(
            named('Google search'),
            ...['g1', 'g2', 'g3'].map(active),
            from('https://www.google.com/', 'g1'),
            from('https://google.de/', 'g2'),
            { type: 'signup', traffic: 'person', data: { source: 'www.google.com' } },
          ),
        ).toEqual([2, 0, 1]);
        expect(
          await change(named('Direct or unknown'), active('d1'), active('d1'), {
            type: 'scan_started',
            traffic: 'person',
            session: 'd1',
          }),
        ).toEqual([1, 1, 0]);
      });

      it('have the country of each visitor and sign-up', async () => {
        const inCountry = (code: string | null) => (body: Sources) =>
          body.countries.find(({ country }) => country === code);
        const ip = '62.44.96.0';
        expect(
          await change(
            inCountry('BG'),
            { ...active('c1'), ip },
            { ...active('c2'), ip, traffic: 'bot' },
            { type: 'scan_started', traffic: 'person', session: 'c1' },
            { type: 'signup', traffic: 'person', ip },
            { type: 'signup', traffic: 'internal', ip },
          ),
        ).toEqual([1, 1, 1]);
        expect(await change(inCountry(null), active('c3'))).toEqual([1, 0, 0]);
      });
    });
  });

  describe('the MCP tools', () => {
    const tool = `tool_${run}`;
    const call = (ms: number, ok: boolean, traffic = 'agent', ageDays = 0) =>
      m.db.execute(m.sql`
        INSERT INTO app_events (event_type, traffic, user_id, event_data, created_at)
        VALUES ('mcp_tool_call', ${traffic}, ${userId}, ${JSON.stringify({ tool, ok, ms })}::jsonb,
          now() - ${ageDays} * interval '1 day')`);

    it('have calls, errors, accounts and the usual duration of the period, without our own', async () => {
      await call(100, true);
      await call(200, false);
      await call(900, true);
      await call(5000, false, 'internal');
      await call(5000, false, 'agent', 31);

      const res = await request(m.app).get('/api/admin/analytics/mcp-tools');

      expect(res.status).toBe(200);
      expect(res.body.tools.filter((row: { tool: string }) => row.tool === tool)).toEqual([
        { tool, calls: 3, errors: 1, accounts: 1, medianMs: 200 },
      ]);
    });
  });

  describe('the errors', () => {
    interface ErrorRow {
      message: string;
      source: string;
      [field: string]: unknown;
    }
    const insertError = (
      event: 'client_error' | 'server_error',
      traffic: string,
      data: object,
      ageHours = 0,
    ) =>
      m.db.execute(m.sql`
        INSERT INTO app_events (event_type, traffic, session_id, event_data, created_at)
        VALUES (${event}, ${traffic}, ${`${run}-e`}, ${JSON.stringify(data)}::jsonb,
          now() - ${ageHours} * interval '1 hour')`);
    const errorsWith = async (part: string): Promise<ErrorRow[]> => {
      const res = await request(m.app).get('/api/admin/analytics/client-errors');
      expect(res.status).toBe(200);
      return res.body.errors.filter((row: ErrorRow) => row.message.includes(part));
    };

    it('of one type are one group, with the release that had it first', async () => {
      const type = { kind: 'error', path: '/pricing', fingerprint: `${run}|one` };
      const message = (hash: string) => `${run}-one at /assets/home-${hash}.js`;
      await insertError(
        'client_error',
        'person',
        { ...type, message: message('DIrwe8TD'), version: 'old11111' },
        5,
      );
      await insertError('client_error', 'person', {
        ...type,
        message: message('Bx81kPqZ'),
        version: 'new22222',
      });

      const rows = await errorsWith(`${run}-one`);
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        source: 'browser',
        automated: false,
        kind: 'error',
        path: '/pricing',
        count: 2,
        visitors: 1,
        version: 'old11111',
      });
      const hours =
        (Date.parse(String(rows[0].lastSeenAt)) - Date.parse(String(rows[0].firstSeenAt))) / 3.6e6;
      expect(hours).toBeCloseTo(5, 1);
    });

    it('of a browser bot are apart, and a server error never is', async () => {
      const type = { kind: 'error', path: '/', fingerprint: `${run}|two`, message: `${run}-two` };
      await insertError('client_error', 'bot', type);
      await insertError('client_error', 'person', type);
      await insertError('server_error', 'bot', {
        method: 'POST',
        route: '/api/things/:id',
        status: 500,
        message: `${run}-two`,
        fingerprint: `${run}|server`,
      });

      const rows = await errorsWith(`${run}-two`);
      expect(rows).toHaveLength(3);
      expect(rows).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ source: 'browser', automated: true, count: 1 }),
          expect.objectContaining({ source: 'browser', automated: false, count: 1 }),
          expect.objectContaining({
            source: 'server',
            automated: false,
            kind: 'server',
            path: 'POST /api/things/:id',
          }),
        ]),
      );
    });

    it('from before the types group by their message', async () => {
      for (const message of [`${run}-old a`, `${run}-old a`, `${run}-old b`]) {
        await insertError('client_error', 'person', { kind: 'render', path: '/', message });
      }
      const rows = await errorsWith(`${run}-old`);
      expect(rows.map(({ message, count, version }) => [message, count, version]).sort()).toEqual([
        [`${run}-old a`, 2, null],
        [`${run}-old b`, 1, null],
      ]);
    });

    it('of 60 bot types do not push out an error of a person', async () => {
      await m.db.execute(m.sql`
        INSERT INTO app_events (event_type, traffic, session_id, event_data)
        SELECT 'client_error', 'bot', ${`${run}-e`}, jsonb_build_object(
          'kind', 'error', 'path', '/', 'message', ${`${run}-bot `}::text || g,
          'fingerprint', ${`${run}|bot`}::text || g)
        FROM generate_series(1, 60) g, generate_series(1, 2)`);
      await insertError('client_error', 'person', {
        kind: 'error',
        path: '/',
        message: `${run}-person`,
        fingerprint: `${run}|person`,
      });

      expect(await errorsWith(`${run}-person`)).toHaveLength(1);
      expect((await errorsWith(`${run}-bot`)).length).toBeLessThanOrEqual(50);
    });
  });

  describe('the scan success rate', () => {
    const rate = async () => {
      const { complete, failed } = (
        (await request(m.app).get('/api/admin/analytics/overview?range=30d')).body as Overview
      ).finished;
      return complete / (complete + failed);
    };
    const scan = (status: string) =>
      m.db.execute(m.sql`
      INSERT INTO analysis_reports (url, user_id, status)
      VALUES (${`https://example.com/rate-${status}`}, ${userId}, ${status})`);

    it('comes from the scans, and a scan of an internal account changes nothing', async () => {
      await scan('complete');
      const { resetInternalAccounts } = await import('../services/internalAccounts');
      const before = await rate();
      expect(before).toBeGreaterThan(0);
      await scan('failed');
      expect(await rate()).toBeLessThan(before);

      vi.stubEnv('INTERNAL_ACCOUNTS', email);
      resetInternalAccounts();
      const without = await rate();
      await scan('failed');
      expect(await rate()).toBe(without);
      vi.unstubAllEnvs();
      resetInternalAccounts();
    });
  });

  describe('the filter for real users', () => {
    const page = `https://filter-${run}.example/`;
    const get = async (path: string) => {
      const res = await request(m.app).get(`/api/admin/analytics/${path}`);
      expect(res.status).toBe(200);
      return res.body;
    };
    const totals = async (who: string) => {
      const o: Overview = await get(`overview?range=today&who=${who}`);
      const sum = (numbers: Record<string, number>) =>
        Object.values(numbers).reduce((a, b) => a + b, 0);
      return {
        users: o.totalAccounts,
        signups: o.accounts.now,
        plans: sum(o.planDistribution),
        origins: sum(o.origins),
        originColumn: o.accountColumns[0].web,
        reports: o.totalScans,
        reportsToday: o.scans.now,
        reportColumn: o.scanColumns[0].web,
        active: o.active.now,
        web: o.channels.web,
      };
    };
    const added = async (who: string, steps: () => Promise<unknown>) => {
      const before = await totals(who);
      await steps();
      const after = await totals(who);
      return Object.fromEntries(
        Object.entries(after)
          .map(([key, value]) => [key, value - before[key as keyof typeof before]])
          .filter(([, value]) => value !== 0),
      );
    };
    /** A scan without an account. Its label is in the event that follows it. */
    const anonymousScan = async (traffic: string | null, secondsAgo: number) => {
      await m.db.execute(m.sql`
        INSERT INTO analysis_reports (url, session_id, created_at)
        VALUES (${`${page}${traffic}`}, ${`${run}-scan`}, now() - ${secondsAgo} * interval '1 second')`);
      if (traffic) {
        await m.db.execute(m.sql`
          INSERT INTO app_events (event_type, traffic, session_id, created_at)
          VALUES ('scan_started', ${traffic}, ${`${run}-scan`},
            now() - ${secondsAgo - 0.2} * interval '1 second')`);
      }
    };

    afterAll(async () => {
      await m.db.execute(m.sql`DELETE FROM analysis_reports WHERE session_id = ${`${run}-scan`}`);
    });

    it('leaves out the scans of bots and of our own browsers, and keeps the others', async () => {
      const scans = async (from: number) => {
        await anonymousScan('bot', from);
        await anonymousScan('internal', from - 20);
        await anonymousScan('person', from - 40);
        await anonymousScan(null, from - 60);
      };
      expect(await added('people', () => scans(3600))).toMatchObject({
        reports: 2,
        reportColumn: 2,
      });
      expect(await added('all', () => scans(3000))).toMatchObject({ reports: 4 });

      const urls = async (who: string) =>
        (await get(`recent-reports?limit=100&who=${who}`))
          .map(({ url }: { url: string }) => url)
          .filter((url: string) => url.startsWith(page));
      expect(new Set(await urls('people'))).toEqual(new Set([`${page}person`, `${page}null`]));
      expect(new Set(await urls('all')).size).toBe(4);
    });

    it('leaves out our own accounts, and is on without a choice', async () => {
      const { resetInternalAccounts } = await import('../services/internalAccounts');
      const [people, all] = [await totals('people'), await totals('all')];
      vi.stubEnv('INTERNAL_ACCOUNTS', email);
      resetInternalAccounts();
      try {
        const without = await totals('people');
        for (const key of [
          'users',
          'signups',
          'plans',
          'origins',
          'originColumn',
          'active',
          'web',
        ] as const)
          expect([key, people[key] - without[key]]).toEqual([key, 1]);
        expect(people.reports - without.reports).toBeGreaterThanOrEqual(SCANS);
        expect(people.reportColumn - without.reportColumn).toBeGreaterThanOrEqual(SCANS);
        expect(await totals('all')).toEqual(all);

        const domains = (await get('overview')).topDomains as { domain: string; count: number }[];
        const every = (await get('overview?who=all')).topDomains as typeof domains;
        const count = (list: typeof domains) =>
          list.find(({ domain }) => domain === 'example.com')?.count ?? 0;
        expect(count(every) - count(domains)).toBeGreaterThanOrEqual(SCANS);

        const isListed = (rows: { id?: string; userId?: string }[]) =>
          rows.some((row) => row.id === userId || row.userId === userId);
        expect(isListed(await get('power-users'))).toBe(false);
        expect(isListed(await get('power-users?who=all'))).toBe(true);
        expect(isListed(await get('recent-reports?limit=100'))).toBe(false);
        expect(isListed(await get('recent-reports?limit=100&who=all'))).toBe(true);
      } finally {
        vi.unstubAllEnvs();
        resetInternalAccounts();
      }
    });
  });

  describe('the source', () => {
    const site = `https://source-${run}.example/`;
    const get = async (path: string) => {
      const res = await request(m.app).get(`/api/admin/analytics/${path}`);
      expect(res.status).toBe(200);
      return res.body;
    };
    const newUser = async (name: string, client?: string) => {
      const { rows } = await m.db.execute(m.sql`
        INSERT INTO users (email, name) VALUES (${`source-${name}-${run}@example.com`}, 'source')
        RETURNING id`);
      const { id } = rows[0] as { id: string };
      if (client)
        await m.db.execute(m.sql`
          INSERT INTO oauth_tokens (token_hash, kind, user_id, client_id, client_name, scopes, grant_id, expires_at)
          VALUES (${randomBytes(32).toString('hex')}, 'access', ${id}, 'c', ${client}, '[]'::jsonb,
            gen_random_uuid(), now())`);
      return id;
    };
    /** `agent` is the program that made the API call of the scan. */
    const scan = async (
      path: string,
      user: string | null,
      {
        source,
        agent,
        daysAgo = 0,
        hasId = true,
      }: { source?: string; agent?: string; daysAgo?: number; hasId?: boolean } = {},
    ) => {
      const time = m.sql`now() - ${daysAgo} * interval '1 day'`;
      let apiUsageLogId: string | undefined;
      if (agent) {
        const { rows } = await m.db.execute(m.sql`
          INSERT INTO api_usage_log (user_id, endpoint, method, status_code, response_time_ms, user_agent, created_at)
          VALUES (${user}, '/analyze', 'POST', 202, 5, ${agent}, ${time}) RETURNING id`);
        if (hasId) apiUsageLogId = String((rows[0] as { id: string }).id);
      }
      await m.db.execute(m.sql`
        INSERT INTO analysis_reports (url, user_id, session_id, final_scores, created_at)
        VALUES (${`${site}${path}`}, ${user}, ${user || source ? null : `${run}-source`},
          ${source ? JSON.stringify({ source, apiUsageLogId }) : null}::jsonb, ${time})`);
    };
    const scansOf = async (query: string) =>
      Object.fromEntries(
        (await get(`recent-reports?limit=100&${query}`))
          .filter(({ url }: { url: string }) => url.startsWith(site))
          .map(({ url, channel }: { url: string; channel: string }) => [
            url.slice(site.length),
            channel,
          ]),
      );

    afterAll(async () => {
      await m.db.execute(m.sql`DELETE FROM analysis_reports WHERE url LIKE ${`${site}%`}`);
      await m.db.execute(
        m.sql`DELETE FROM users WHERE email LIKE ${`source-%-${run}@example.com`}`,
      );
    });

    it('of a scan is where somebody started it, and the filter takes the scans of its accounts', async () => {
      const before = {
        claude: (await get('overview?range=today&origin=claude')) as Overview,
        wordpress: (await get('overview?range=today&origin=wordpress')) as Overview,
      };
      const claude = await newUser('claude', 'Claude');
      const web = await newUser('web');
      await scan('claude-page', claude);
      await scan('claude-agent', claude, {
        source: 'api',
        agent: 'genready-mcp/1.3.0',
        hasId: false,
      });
      // A scan from the days without a log of the calls.
      await scan('claude-old', claude, { source: 'api', daysAgo: 0.001 });
      await scan('web-page', web);
      await scan('web-curl', web, { source: 'api', agent: 'curl/8' });
      await scan('web-plugin', web, { source: 'api', agent: 'GenReady-WordPress/1.5' });
      await scan('nobody', null);
      await scan('nobody-plugin', null, { source: 'wordpress' });

      const ofClaude = { 'claude-page': 'web', 'claude-agent': 'agent' };
      const ofWeb = { 'web-page': 'web', 'web-curl': 'api', 'web-plugin': 'wordpress' };
      expect(await scansOf('range=30d&origin=claude')).toEqual({
        ...ofClaude,
        'claude-old': 'agent',
      });
      expect(await scansOf('range=30d&origin=web')).toEqual({ ...ofWeb, nobody: 'web' });
      expect(await scansOf('range=30d&origin=wordpress')).toEqual({ 'nobody-plugin': 'wordpress' });
      expect(Object.keys(await scansOf('range=30d'))).toHaveLength(8);

      const after = (await get('overview?range=today&origin=claude')) as Overview;
      expect(after.accounts.now - before.claude.accounts.now).toBe(1);
      expect(after.totalAccounts - before.claude.totalAccounts).toBe(1);
      expect(after.origins.web).toBe(0);
      expect(after.totalScans - before.claude.totalScans).toBe(3);
      expect(after.scanChannels.agent - before.claude.scanChannels.agent).toBeGreaterThanOrEqual(1);
      expect(after.topDomains.map(({ domain }) => domain)).toContain(`source-${run}.example`);
      const plugin = (await get('overview?range=today&origin=wordpress')) as Overview;
      expect(plugin.scans.now - before.wordpress.scans.now).toBe(1);

      const ids = async (query: string) =>
        (await get(`power-users?${query}`)).map(({ id }: { id: string }) => id);
      expect(await ids('origin=claude')).toContain(claude);
      expect(await ids('origin=claude')).not.toContain(userId);
      expect(await ids('origin=chatgpt')).not.toContain(claude);
    });

    it('must be one of the list', async () => {
      const paths = ['overview', 'cohorts', 'features', 'plans', 'mcp-tools', 'accounts'];
      for (const path of [...paths, 'power-users', 'recent-reports']) {
        const res = await request(m.app).get(`/api/admin/analytics/${path}?origin=x`);
        expect([path, res.status]).toEqual([path, 400]);
      }
    });
  });

  describe('the scans of our own sites', () => {
    const own = `own-${run}.example`;
    const other = `notown-${run}.example`;
    const scans = async (who: string) => {
      const res = await request(m.app).get(
        `/api/admin/analytics/recent-reports?limit=100&who=${who}`,
      );
      return res.body
        .map(({ url }: { url: string }) => url)
        .filter((url: string) => url.includes(run) && !url.includes('filter-'))
        .sort();
    };

    afterAll(async () => {
      await m.db.execute(m.sql`DELETE FROM analysis_reports WHERE session_id = ${`${run}-own`}`);
    });

    it('are ours, with an account and without, but not those of the product itself', async () => {
      const { resetInternalAccounts } = await import('../services/internalAccounts');
      const urls = {
        ours: [
          `https://${own}/`,
          `http://WWW.${own}:8080/a?b=https://${other}`,
          `https://a.${own}/`,
        ],
        theirs: [`https://${other}/`, `https://${other}/${own}`, `https://genready.ai/?${run}`],
      };
      for (const url of [...urls.ours, ...urls.theirs])
        for (const account of [userId, null])
          await m.db.execute(m.sql`
            INSERT INTO analysis_reports (url, session_id, user_id)
            VALUES (${url}, ${`${run}-own`}, ${account})`);
      vi.stubEnv('INTERNAL_ACCOUNTS', `@${own},@genready.ai`);
      resetInternalAccounts();
      try {
        const twice = (list: string[]) => [...list, ...list].sort();
        expect(await scans('people')).toEqual(twice(urls.theirs));
        expect(await scans('all')).toEqual(twice([...urls.ours, ...urls.theirs]));
      } finally {
        vi.unstubAllEnvs();
        resetInternalAccounts();
      }
    });
  });

  describe('the labels of old rows', () => {
    const labelOf = async (session: string) =>
      (
        await m.db.execute(
          m.sql`SELECT traffic FROM app_events WHERE session_id = ${`${run}-${session}`}`,
        )
      ).rows.map((row) => (row as { traffic: string | null }).traffic);
    const old = (session: string, type: string, userAgent: string, traffic: string | null) =>
      m.db.execute(m.sql`
        INSERT INTO app_events (event_type, traffic, session_id, user_agent)
        VALUES (${type}, ${traffic}, ${`${run}-${session}`}, ${userAgent})`);
    const PLAYWRIGHT =
      'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/156.0.8078.4 Safari/537.36';

    it('are written only with --write, and a label that exists stays', async () => {
      const { labelOldEvents } = await import('../../scripts/label-old-events');
      await old('old-1', 'page_view', PLAYWRIGHT, null);
      await old('old-2', 'client_error', PLAYWRIGHT, 'person');
      await old('old-3', 'api_request', PLAYWRIGHT, null);

      const counts = await labelOldEvents({ write: false });
      expect(counts.bot).toBeGreaterThan(0);
      expect(await labelOf('old-1')).toEqual([null]);

      // Other suites write to the same database, so the counts are no exact numbers.
      await labelOldEvents({ write: true });
      expect(await labelOf('old-1')).toEqual(['bot']);
      expect(await labelOf('old-2')).toEqual(['person']);
      // The request log is no part of the statistics.
      expect(await labelOf('old-3')).toEqual([null]);
    });
  });
});
