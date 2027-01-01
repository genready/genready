import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import express from 'express';
import request from 'supertest';
import type { CohortRow, Cohorts, FeatureRow, PlansView } from '../services/accountInsights';

/**
 * The numbers of accounts on a real database. Runs only with WP_DB_TESTS=1
 * against the e2e test database in ~/.genready-e2e-db. Never prints the URL.
 * The database has rows of other runs, so each test compares before and after.
 */
const RUN = process.env.WP_DB_TESTS === '1';
const TIMEOUT_MS = 60_000;
const run = randomBytes(4).toString('hex');
const like = `insights-${run}-%@example.com`;
const DAY_MS = 24 * 60 * 60 * 1000;
const HOUR_MS = DAY_MS / 24;

const { internal } = vi.hoisted(() => ({ internal: [] as string[] }));
vi.mock('../services/internalAccounts', () => ({ internalUserIds: async () => internal }));
vi.mock('../auth', () => ({
  optionalAuthenticateToken: (_req: any, _res: any, next: any) => next(),
  authenticateToken: (_req: any, _res: any, next: any) => next(),
  requireAdmin: (_req: any, _res: any, next: any) => next(),
}));

/** Monday 00:00 UTC of the week 3 weeks ago: weeks 1 and 2 after it are complete. */
const today = new Date();
const monday =
  Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate()) -
  ((today.getUTCDay() + 6) % 7) * DAY_MS -
  3 * 7 * DAY_MS;
const week = new Date(monday).toISOString().slice(0, 10);
const signedUpAt = monday + DAY_MS;

describe.skipIf(!RUN)('numbers of accounts on a real database', { timeout: TIMEOUT_MS }, () => {
  let m: {
    db: (typeof import('../db'))['db'];
    pool: (typeof import('../db'))['pool'];
    sql: (typeof import('drizzle-orm'))['sql'];
    app: express.Express;
  };
  let count = 0;

  const query = async <T>(text: ReturnType<typeof m.sql>) =>
    (await m.db.execute(text)).rows as unknown as T[];
  const get = async <T>(path: string): Promise<T> => {
    const res = await request(m.app).get(`/api/admin/analytics/${path}`);
    expect(res.status).toBe(200);
    return res.body as T;
  };
  const iso = (ms: number) => new Date(ms).toISOString();

  /** An account with its sign-up row. */
  const newUser = async ({
    signup = signedUpAt,
    plan = 'free',
    via = null as string | null,
  } = {}) => {
    const [{ id }] = await query<{ id: string }>(m.sql`
      INSERT INTO users (email, name, plan, created_via, created_at)
      VALUES (${`insights-${run}-${count++}@example.com`}, 'insights', ${plan}, ${via}, ${iso(signup)})
      RETURNING id`);
    await history(id, { kind: 'signup', at: signup });
    return id;
  };
  interface HistoryRow {
    kind: string;
    at?: number;
    from?: string;
    to?: string;
    trial?: boolean;
    paid?: boolean;
    detail?: string;
  }
  const history = (id: string | null, row: HistoryRow) =>
    query(m.sql`
      INSERT INTO account_history
        (user_id, kind, from_plan, to_plan, trial, paid, detail, account_age_days, created_at)
      VALUES (${id}, ${row.kind}, ${row.from ?? null}, ${row.to ?? null}, ${row.trial ?? null},
        ${row.paid ?? null}, ${row.detail ?? null}, ${id ? 0 : 4242}, ${iso(row.at ?? Date.now())})`);
  const scan = (id: string, at: number, status = 'complete') =>
    query<{ id: string }>(m.sql`
      INSERT INTO analysis_reports (url, user_id, status, created_at)
      VALUES ('https://example.com/', ${id}, ${status}, ${iso(at)}) RETURNING id`);
  const event = (
    id: string,
    type: string,
    at = Date.now(),
    data: object = {},
    traffic = 'person',
  ) =>
    query(m.sql`
      INSERT INTO app_events (user_id, session_id, event_type, event_data, traffic, created_at)
      VALUES (${id}, ${`${run}-${id}`}, ${type}, ${JSON.stringify(data)}::jsonb, ${traffic}, ${iso(at)})`);
  const apiCall = (id: string, userAgent: string | null, at = Date.now(), path = '/reports') =>
    query(m.sql`
      INSERT INTO api_usage_log
        (user_id, endpoint, method, status_code, response_time_ms, user_agent, created_at)
      VALUES (${id}, ${path}, 'GET', 200, 5, ${userAgent}, ${iso(at)})`);
  const grant = (id: string, at: number, client: string | null = null) =>
    query(m.sql`
      INSERT INTO oauth_tokens (token_hash, kind, user_id, client_id, client_name, scopes, grant_id, expires_at, created_at)
      VALUES (${randomBytes(32).toString('hex')}, 'access', ${id}, 'c', ${client}, '[]'::jsonb, gen_random_uuid(),
        now(), ${iso(at)})`);

  /** The week of the test accounts, and from the whole period where they start and work. */
  const cohort = async (): Promise<CohortRow & Pick<Cohorts['total'], 'origins' | 'channels'>> => {
    const { rows, total } = await get<Cohorts>('cohorts?range=30d');
    const { origins, channels } = total;
    return { ...rows.find((row) => row.week === week)!, origins, channels };
  };
  /** The accounts of each feature. */
  const features = async (range = '30d') =>
    Object.fromEntries(
      (await get<FeatureRow[]>(`features?range=${range}`)).map((row) => [row.id, row.accounts]),
    );
  const plans = () => get<PlansView>('plans?range=90d');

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
  }, TIMEOUT_MS);

  beforeEach(() => {
    internal.length = 0;
  });

  afterAll(async () => {
    if (!m) return;
    const { sql } = m;
    const own = sql`(SELECT id FROM users WHERE email LIKE ${like})`;
    await query(sql`DELETE FROM account_history WHERE user_id IN ${own}`);
    // The rows of deleted accounts. No other test uses this age.
    await query(sql`DELETE FROM account_history WHERE user_id IS NULL AND account_age_days = 4242`);
    await query(
      sql`DELETE FROM app_events WHERE user_id IN ${own} OR session_id LIKE ${`${run}%`}`,
    );
    await query(sql`DELETE FROM users WHERE email LIKE ${like}`);
    await m.pool.end();
  }, TIMEOUT_MS);

  describe('the weeks of sign-ups', () => {
    it('are the weeks of the period, the newest first, with the date from which returns are exact', async () => {
      const from = new Date(monday - 4 * 7 * DAY_MS).toISOString().slice(0, 10);
      const to = today.toISOString().slice(0, 10);
      const { exactFrom, rows } = await get<Cohorts & { exactFrom: string }>(
        `cohorts?range=custom&from=${from}&to=${to}`,
      );
      expect(exactFrom).toBe('2026-12-31');
      expect(rows).toHaveLength(8);
      expect(rows[3].week).toBe(week);
      expect(rows.map((row) => row.active.length)).toEqual([0, 0, 1, 2, 3, 4, 5, 6]);
    });

    it('have only the accounts of the period, and so has the list', async () => {
      const day = (ms: number) => new Date(ms).toISOString().slice(0, 10);
      const own = `range=custom&from=${day(signedUpAt)}&to=${day(signedUpAt)}`;
      const before = await get<Cohorts>(`cohorts?${own}`);
      const [inside] = [await newUser(), await newUser({ signup: signedUpAt + DAY_MS })];
      const after = await get<Cohorts>(`cohorts?${own}`);
      expect(after.rows).toHaveLength(1);
      expect(after.rows[0].accounts - before.rows[0].accounts).toBe(1);
      expect(after.total.accounts - before.total.accounts).toBe(1);
      const list = await get<{ id: string; email: string }[]>(`accounts?week=${week}&${own}`);
      expect(list.filter(({ email }) => email.includes(run)).map(({ id }) => id)).toContain(inside);
      expect(list).toHaveLength(after.total.accounts);
    });

    it('add up who came back, from the accounts whose week is complete', async () => {
      const total = async () => (await get<Cohorts>('cohorts?range=30d')).total.active;
      const before = await total();
      const [back, recent] = [await newUser(), await newUser({ signup: monday + 8 * DAY_MS })];
      await event(back, 'page_view', signedUpAt + 7 * DAY_MS);
      // This week is not complete.
      await event(recent, 'page_view', monday + 21 * DAY_MS);
      const after = await total();
      const more = after
        .slice(0, 2)
        .map((row, i) => [row.accounts - before[i].accounts, row.active - before[i].active]);
      expect(more).toEqual([
        [2, 1],
        [1, 0],
      ]);
    });

    it('count the accounts with a finished scan in 7 days', async () => {
      const before = await cohort();
      const [fast, late, none, failed, early, gone] = [
        await newUser(),
        await newUser(),
        await newUser(),
        await newUser(),
        await newUser(),
        await newUser(),
      ];
      await scan(fast, signedUpAt + 2 * HOUR_MS);
      await scan(late, signedUpAt + 9 * DAY_MS);
      await scan(failed, signedUpAt + HOUR_MS, 'failed');
      // A visitor scans, then signs up: the report moves to the account.
      await scan(early, signedUpAt - HOUR_MS);
      await query(m.sql`UPDATE account_history SET user_id = NULL, account_age_days = 4242
        WHERE user_id = ${gone}`);
      const after = await cohort();
      expect(after.accounts - before.accounts).toBe(6);
      expect(after.activated - before.activated).toBe(2);
      expect(after.origins.web.accounts - before.origins.web.accounts).toBe(6);
      // The median of 2 hours and of 0 hours, when the database has no other account.
      const { total } = await get<Cohorts>('cohorts?range=30d');
      if (total.activated === 2) expect(total.medianHoursToFirstScan).toBe(1);

      const open = await get<{ id: string; email: string; activated: boolean }[]>(
        `accounts?range=30d&week=${week}&activated=false`,
      );
      const ids = [fast, late, none, failed, early];
      const own = open.filter((row) => ids.includes(row.id));
      expect(own.map((row) => row.id).sort()).toEqual([late, none, failed].sort());
      const done = await get<{ id: string }[]>(`accounts?week=${week}&activated=true`);
      expect(done.map((row) => row.id)).toEqual(expect.arrayContaining([fast, early]));
      expect(done.map((row) => row.id)).not.toContain(late);
    });

    it('do not take a page of a site scan for a scan of its own', async () => {
      const user = await newUser();
      const [report] = await scan(user, signedUpAt + HOUR_MS);
      const [domain] = await query<{ id: string }>(m.sql`
        INSERT INTO domains (user_id, hostname, verification_token)
        VALUES (${user}, ${`${run}.example`}, 'x') RETURNING id`);
      const [site] = await query<{ id: string }>(m.sql`
        INSERT INTO site_analyses (user_id, domain_id, status, created_at)
        VALUES (${user}, ${domain.id}, 'analyzing', ${iso(signedUpAt)}) RETURNING id`);
      const before = await cohort();
      await query(m.sql`
        INSERT INTO site_analysis_pages (site_analysis_id, url, page_type, analysis_report_id)
        VALUES (${site.id}, 'https://example.com/', 'home', ${report.id})`);
      expect((await cohort()).activated - before.activated).toBe(-1);
      await query(m.sql`UPDATE site_analyses SET status = 'complete' WHERE id = ${site.id}`);
      expect((await cohort()).activated - before.activated).toBe(0);
    });

    it('count an account as active by what it does, never by api_request', async () => {
      const user = await newUser();
      const nextWeek = signedUpAt + 7 * DAY_MS;
      const before = await cohort();
      await event(user, 'api_request', nextWeek);
      await event(user, 'page_view', nextWeek, {}, 'internal');
      await event(user, 'page_view', signedUpAt); // Week 0.
      expect(await cohort()).toEqual(before);

      await event(user, 'page_view', nextWeek);
      await event(user, 'page_view', nextWeek + DAY_MS);
      const web = await cohort();
      expect(web.active).toEqual([before.active[0] + 1, before.active[1]]);
      expect(web.channels).toEqual({ ...before.channels, web: before.channels.web + 1 });

      await apiCall(user, 'genready-mcp/1.2.0', nextWeek + 7 * DAY_MS);
      await apiCall(user, 'curl/8.5.0', nextWeek + 7 * DAY_MS);
      await apiCall(user, 'GenReady-WordPress/1.4.2; WordPress/6.9', nextWeek + 7 * DAY_MS);
      const all = await cohort();
      expect(all.active).toEqual([before.active[0] + 1, before.active[1] + 1]);
      expect(all.channels).toEqual({
        web: before.channels.web + 1,
        agent: before.channels.agent + 1,
        wordpress: before.channels.wordpress + 1,
        api: before.channels.api + 1,
      });
    });

    it('tell where an account started', async () => {
      const [before, use] = [await cohort(), await features()];
      const soon = signedUpAt + 60_000;
      await grant(await newUser(), soon, 'Claude');
      await grant(await newUser(), soon, 'Claude Code (genready)');
      await grant(await newUser(), soon, 'ChatGPT');
      await grant(await newUser(), soon, 'Cursor');
      await grant(await newUser(), soon);
      await grant(await newUser(), signedUpAt + 2 * DAY_MS, 'Claude');
      const plugin = await newUser({ via: 'wordpress' });
      await scan(plugin, signedUpAt);
      const byEvent = await newUser();
      await event(byEvent, 'agent_connected', soon, { client: 'chatgpt' }, 'internal');
      await event(byEvent, 'agent_connected', soon, { client: 'claude_code' });
      // The first agent counts, not the last one.
      await grant(byEvent, soon + 1000, 'Claude');
      const after = await cohort();
      const more = Object.fromEntries(
        Object.entries(after.origins)
          .map(([id, { accounts, activated }]) => {
            const old = before.origins[id as keyof typeof before.origins];
            return [id, [accounts - old.accounts, activated - old.activated]] as const;
          })
          .filter(([, [accounts]]) => accounts !== 0),
      );
      expect(more).toEqual({
        web: [1, 0],
        claude: [1, 0],
        claude_code: [2, 0],
        chatgpt: [1, 0],
        other_agent: [2, 0],
        wordpress: [1, 1],
      });
      const list = await get<{ id: string; origin: string }[]>(`accounts?week=${week}&range=30d`);
      expect(list.find(({ id }) => id === byEvent)?.origin).toBe('claude_code');
      const used = await features();
      expect(used.agent_connected - use.agent_connected).toBe(7);
      expect(used.agent_used).toEqual(use.agent_used);
    });

    it('do not take a loaded tool list for the use of a tool', async () => {
      const [before, use] = [await cohort(), await features()];
      await event(await newUser(), 'mcp_tools_listed', signedUpAt + 7 * DAY_MS);
      const used = await features();
      expect(used.agent_loaded - use.agent_loaded).toBe(1);
      expect(used.agent_used).toEqual(use.agent_used);
      expect((await cohort()).active).toEqual(before.active);
    });
  });

  it('can be the numbers of the accounts of one source', async () => {
    const [claude, web] = [await newUser({ plan: 'pro1' }), await newUser({ plan: 'pro1' })];
    await grant(claude, signedUpAt + 60_000, 'Claude');
    for (const id of [claude, web]) {
      await scan(id, signedUpAt + HOUR_MS);
      await event(id, 'page_view', signedUpAt + 7 * DAY_MS);
      await event(id, 'pdf_downloaded');
      await event(id, 'mcp_tool_call', Date.now(), { tool: `source-${run}`, ok: true, ms: 5 });
      await history(id, { kind: 'plan_changed', from: 'free', to: 'pro1', trial: true });
    }
    await history(null, { kind: 'deleted', from: 'free' });
    const numbers = async (origin: string) => {
      const query = `range=30d${origin && `&origin=${origin}`}`;
      const { total } = await get<Cohorts>(`cohorts?${query}`);
      const used = await get<FeatureRow[]>(`features?${query}`);
      const { period } = await get<PlansView>(`plans?${query}`);
      const { tools } = await get<{ tools: { tool: string; calls: number }[] }>(
        `mcp-tools?${query}`,
      );
      const list = await get<{ id: string }[]>(`accounts?feature=pdf&${query}`);
      return {
        accounts: total.accounts,
        activated: total.activated,
        others: total.accounts - (total.origins[origin as 'claude']?.accounts ?? 0),
        back: total.active[0].active,
        pdf: used.find(({ id }) => id === 'pdf')!.accounts,
        started: period.started,
        deleted: period.deleted,
        calls: tools.find(({ tool }) => tool === `source-${run}`)?.calls,
        listed: [claude, web].map((id) => list.some((row) => row.id === id)),
      };
    };
    const [all, ofClaude, ofWeb] = [
      await numbers(''),
      await numbers('claude'),
      await numbers('web'),
    ];
    expect(ofClaude).toMatchObject({ others: 0, deleted: 0, calls: 1, listed: [true, false] });
    expect(ofWeb).toMatchObject({ others: 0, deleted: 0, calls: 1, listed: [false, true] });
    expect(all).toMatchObject({ calls: 2, listed: [true, true] });
    expect(all.deleted).toBeGreaterThanOrEqual(1);
    for (const key of ['accounts', 'activated', 'back', 'pdf', 'started'] as const) {
      expect([key, ofClaude[key] >= 1, ofWeb[key] >= 1]).toEqual([key, true, true]);
      expect([key, all[key] >= ofClaude[key] + ofWeb[key]]).toEqual([key, true]);
    }
  });

  it('leave out our own accounts everywhere', async () => {
    const user = await newUser({ plan: 'pro1' });
    internal.push(user);
    const before = [await cohort(), await features(), await plans()];
    await scan(user, signedUpAt);
    await event(user, 'page_view', signedUpAt + 7 * DAY_MS);
    await event(user, 'fix_taken');
    await history(user, { kind: 'plan_changed', from: 'free', to: 'pro1', trial: true });
    await history(user, { kind: 'first_payment' });
    await history(user, { kind: 'cancel_scheduled', detail: 'unused' });
    expect([await cohort(), await features(), await plans()]).toEqual(before);
    const rows = await get<{ id: string }[]>(`accounts?week=${week}`);
    expect(rows.map((row) => row.id)).not.toContain(user);
  });

  describe('the features', () => {
    it('count an account once, with the old names of an event', async () => {
      const user = await newUser();
      const both = async () => [await features('7d'), await features()];
      const before = await both();
      await event(user, 'fix_taken');
      await event(user, 'fix_taken');
      await event(user, 'pdf_downloaded', Date.now() - 20 * DAY_MS);
      await event(user, 'share_link_copied', Date.now() - 31 * DAY_MS);
      await event(user, 'ai_bots_upgrade_prompt_seen');
      await apiCall(user, 'genready-mcp/1.2.0');
      await apiCall(user, null);
      await apiCall(user, 'GenReady-WordPress/1.4.2; WordPress/6.9');
      await scan(user, Date.now());
      const after = await both();
      const more = Object.fromEntries(
        Object.keys(after[0])
          .map((id) => [id, [0, 1].map((i) => after[i][id] - before[i][id])] as const)
          .filter(([, counts]) => counts.some((count) => count !== 0)),
      );
      expect(more).toEqual({
        page_scan: [1, 1],
        fix_taken: [1, 1],
        pdf: [0, 1],
        agent_used: [1, 1],
        wordpress: [1, 1],
        // A client without a name is no agent.
        api: [1, 1],
        upgrade_prompt: [1, 1],
      });
      const inWeek = await get<{ id: string }[]>('accounts?feature=pdf&range=7d');
      expect(inWeek.map(({ id }) => id)).not.toContain(user);
      const list =
        await get<{ id: string; channels: string[]; lastActiveAt: string }[]>(
          'accounts?feature=pdf',
        );
      const row = list.find(({ id }) => id === user)!;
      expect([...row.channels].sort()).toEqual(['agent', 'api', 'wordpress']);
      expect(Date.now() - Date.parse(row.lastActiveAt)).toBeLessThan(HOUR_MS);
    });

    // An invited person has no sign-up row, but uses features.
    it('have as many accounts in the list as in the number', async () => {
      const [invited, ours] = [await newUser({ via: 'invite' }), await newUser()];
      await query(m.sql`DELETE FROM account_history WHERE user_id = ${invited}`);
      internal.push(ours);
      await event(invited, 'fix_taken');
      await event(ours, 'fix_taken');
      const list = await get<{ id: string }[]>('accounts?feature=fix_taken');
      expect(list.map(({ id }) => id)).toContain(invited);
      expect(list.map(({ id }) => id)).not.toContain(ours);
      expect(list).toHaveLength((await features()).fix_taken);
    });

    // Until 2026-12-29 the MCP server had the name of Node.
    it('take a call with the name "node" for an agent only before 2026-12-30', async () => {
      const user = await newUser();
      const before = await features();
      await apiCall(user, 'node');
      const after = await features();
      expect(after.api - before.api).toBe(1);
      expect(after.agent_used).toEqual(before.agent_used);
    });

    it('are in the order of the table, also with 0 accounts', async () => {
      const rows = await get<FeatureRow[]>('features');
      expect(rows.map(({ id }) => id)).toEqual([
        'page_scan',
        'site_scan',
        'report_tabs',
        'fix_taken',
        'finding_state',
        'share',
        'pdf',
        'agent_connected',
        'agent_loaded',
        'agent_used',
        'wordpress',
        'api',
        'scheduled',
        'search_console',
        'cloudflare',
        'ai_visibility',
        'upgrade_prompt',
        'checkout',
      ]);
      expect(rows.every(({ label }) => label.length > 0)).toBe(true);
    });
  });

  describe('the plans', () => {
    type Numbers = Record<string, number>;
    const numbers = async (): Promise<Numbers> => {
      const view = await plans();
      return {
        ...view.now,
        ...view.period,
        atMonthStart: view.customersAtMonthStart,
        endedThisMonth: view.customersEndedThisMonth,
      };
    };
    /** What the steps add, without the zeros. */
    const added = async (steps: () => Promise<unknown>) => {
      const before = await numbers();
      await steps();
      const after = await numbers();
      return Object.fromEntries(
        Object.entries(after)
          .map(([key, value]) => [key, value - before[key]])
          .filter(([, value]) => value !== 0),
      );
    };
    const lastMonth = Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), 1) - 3 * DAY_MS;
    const buys = (id: string, at?: number, paid = false) =>
      history(id, { kind: 'plan_changed', from: 'free', to: 'pro1', trial: false, paid, at });
    const pays = (id: string, at?: number) => history(id, { kind: 'first_payment', at });
    const leaves = (id: string, paid: boolean, at?: number) =>
      history(id, { kind: 'plan_changed', from: 'pro1', to: 'free', trial: false, paid, at });

    it('count a trial, and its end without a payment', async () => {
      const user = await newUser({ plan: 'pro1' });
      expect(
        await added(async () => {
          await query(
            m.sql`UPDATE users SET trial_ends_at = now() + interval '1 day' WHERE id = ${user}`,
          );
          await buys(user);
        }),
      ).toEqual({ trials: 1, started: 1 });
      expect(
        await added(async () => {
          await query(m.sql`UPDATE users SET plan = 'free' WHERE id = ${user}`);
          await leaves(user, false);
        }),
      ).toEqual({ trials: -1, trialsEndedUnpaid: 1 });
    });

    it('count a new customer, and a customer from before the month who leaves', async () => {
      const [fresh, old] = [await newUser({ plan: 'pro1' }), await newUser({ plan: 'pro1' })];
      expect(
        await added(async () => {
          await buys(fresh);
          await pays(fresh);
        }),
      ).toEqual({ customers: 1, started: 1 });
      expect(await added(() => pays(old, lastMonth))).toEqual({ customers: 1, atMonthStart: 1 });
      expect(
        await added(async () => {
          await query(m.sql`UPDATE users SET plan = 'free' WHERE id = ${old}`);
          await leaves(old, true);
        }),
      ).toEqual({ customers: -1, customersEnded: 1, endedThisMonth: 1 });
    });

    it('count a customer who comes back as new in this month', async () => {
      const user = await newUser({ plan: 'pro1' });
      await pays(user, lastMonth - DAY_MS);
      await leaves(user, true, lastMonth);
      await query(m.sql`UPDATE users SET plan = 'free' WHERE id = ${user}`);
      expect(
        await added(async () => {
          await query(m.sql`UPDATE users SET plan = 'pro1' WHERE id = ${user}`);
          await buys(user, undefined, true);
        }),
      ).toEqual({ customers: 1, started: 1 });
    });

    it('count a person who tried, left and then buys once, also when the payment came first', async () => {
      const user = await newUser({ plan: 'pro1' });
      await leaves(user, false, lastMonth);
      expect(
        await added(async () => {
          await pays(user);
          await buys(user, undefined, true);
        }),
      ).toEqual({ customers: 1, started: 1 });
    });

    it('count an account that is deleted on a paid plan', async () => {
      expect(
        await added(() =>
          history(null, { kind: 'deleted', from: 'pro1', paid: true, detail: 'self' }),
        ),
      ).toEqual({ customersEnded: 1, deleted: 1, atMonthStart: 1, endedThisMonth: 1 });
      expect(
        await added(() => history(null, { kind: 'deleted', from: 'free', paid: false })),
      ).toEqual({ deleted: 1 });
    });

    it('count a cancellation until it is undone or the account is gone', async () => {
      const user = await newUser({ plan: 'pro1' });
      const reason = async () =>
        (await plans()).reasons.find((row) => row.reason === 'too_expensive')?.count ?? 0;
      const reasons = await reason();
      expect(
        await added(() => history(user, { kind: 'cancel_scheduled', detail: 'too_expensive' })),
      ).toEqual({ cancelScheduled: 1 });
      expect(await reason()).toBe(reasons + 1);
      expect(await added(() => history(user, { kind: 'cancel_undone' }))).toEqual({
        cancelScheduled: -1,
      });
      expect(await added(() => history(null, { kind: 'cancel_scheduled' }))).toEqual({});
    });

    it('list the newest rows without the sign-ups', async () => {
      const user = await newUser();
      await buys(user, Date.now() + 1000);
      const { rows } = await plans();
      expect(rows.length).toBeLessThanOrEqual(50);
      expect(rows[0]).toEqual({
        at: expect.stringMatching(/^\d{4}-\d\d-\d\dT.*Z$/),
        kind: 'plan_changed',
        fromPlan: 'free',
        toPlan: 'pro1',
        detail: null,
        userId: user,
      });
      expect(rows.some((row) => row.kind === 'signup')).toBe(false);
    });
  });

  describe('the numbers of one week', () => {
    const numbers = async () => {
      const { getWeekNumbers } = await import('../services/weekNumbers');
      const { active, ...rest } = await getWeekNumbers(new Date(monday));
      return { ...rest, ...active } as Record<string, number>;
    };
    const added = async (steps: () => Promise<unknown>) => {
      const before = await numbers();
      await steps();
      const after = await numbers();
      return Object.fromEntries(
        Object.entries(after)
          .map(([key, value]) => [key, value - before[key]])
          .filter(([, value]) => value !== 0),
      );
    };
    const DAY_BEFORE = monday - 1;
    const NEXT_WEEK = monday + 7 * DAY_MS;

    it('know no visitors for a week that started before the count of them', async () => {
      const { getWeekNumbers } = await import('../services/weekNumbers');
      const { visitors } = await getWeekNumbers(new Date('2020-01-06T00:00:00Z'));
      expect(visitors).toBeNull();
    });

    it('count the accounts and what they do', async () => {
      await event(await newUser({ signup: DAY_BEFORE }), 'visitor_active', DAY_BEFORE);
      expect(
        await added(async () => {
          const user = await newUser();
          await newUser({ signup: DAY_BEFORE });
          await newUser({ signup: NEXT_WEEK });
          await scan(user, signedUpAt);
          await event(user, 'page_view', signedUpAt);
          await event(user, 'visitor_active', signedUpAt);
          await event(user, 'scan_started', signedUpAt);
          await event(user, 'visitor_active', NEXT_WEEK);
          await apiCall(user, 'genready-mcp/1.2.0', signedUpAt);
        }),
      ).toEqual({ newAccounts: 1, activated: 1, visitors: 1, scanVisitors: 1, web: 1, agent: 1 });
    });

    it('count the plans, also of a deleted account', async () => {
      const at = signedUpAt;
      expect(
        await added(async () => {
          const user = await newUser({ signup: DAY_BEFORE });
          await history(user, { kind: 'plan_changed', from: 'free', to: 'pro1', trial: true, at });
          await history(user, { kind: 'first_payment', at });
          await history(user, { kind: 'cancel_scheduled', at });
          await history(user, { kind: 'plan_changed', from: 'pro1', to: 'free', paid: true, at });
          await history(null, { kind: 'deleted', from: 'pro1', paid: true, at });
          await history(user, { kind: 'plan_changed', from: 'pro1', to: 'free', paid: false, at });
          await history(null, { kind: 'deleted', from: 'free', at });
          await history(null, { kind: 'deleted', from: 'free', at: NEXT_WEEK });
        }),
      ).toEqual({
        newTrials: 1,
        newCustomers: 1,
        cancelScheduled: 1,
        trialsEndedUnpaid: 1,
        customersEnded: 2,
        deleted: 2,
      });
    });

    it('count an error type in its first week, and none of a bot', async () => {
      const error = (type: string, at: number, traffic = 'person', kind = 'client_error') =>
        query(m.sql`
          INSERT INTO app_events (session_id, event_type, event_data, traffic, created_at)
          VALUES (${`${run}-e`}, ${kind}, ${JSON.stringify({ fingerprint: `${run} ${type}` })}::jsonb,
            ${traffic}, ${iso(at)})`);
      expect(
        await added(async () => {
          await error('old', DAY_BEFORE);
          await error('old', signedUpAt);
          await error('new', signedUpAt);
          await error('new', signedUpAt + 1000);
          await error('server', signedUpAt, 'bot', 'server_error');
          await error('bot', signedUpAt, 'bot');
          await error('later', NEXT_WEEK);
        }),
      ).toEqual({ newErrorTypes: 2 });
    });
  });

  describe('the timeline of one account', () => {
    interface Item {
      at: string;
      kind: string;
      name: string;
      detail: string | null;
    }
    const timeline = async (id: string) =>
      (await get<{ items: Item[] }>(`accounts/${id}/timeline`)).items;
    const ago = (hours: number) => Date.now() - hours * HOUR_MS;

    it('has what the account did, the newest first, without an address or a search', async () => {
      const user = await newUser();
      await query(m.sql`DELETE FROM account_history WHERE user_id = ${user}`);
      await event(user, 'page_view', ago(6), { path: '/dashboard/domains/1/visibility' });
      await event(user, 'api_request', ago(5), { path: '/api/x' });
      await event(user, 'client_error', ago(5), { message: 'secret message' });
      await event(user, 'help_search', ago(4), { query: 'secret question' });
      await history(user, { kind: 'plan_changed', from: 'free', to: 'pro1', at: ago(3) });
      await query(m.sql`
        INSERT INTO analysis_reports (url, user_id, status, created_at)
        VALUES ('https://secret.example/page', ${user}, 'complete', ${iso(ago(2))})`);
      await apiCall(user, 'secret-agent/1.0', ago(1));
      // A wrong address of the API is stored as the agent wrote it.
      await apiCall(user, null, ago(0.5), '/analyze/https%3a%2f%2fsecret.example');

      const items = await timeline(user);
      expect(items.map(({ kind, name, detail }) => [kind, name, detail])).toEqual([
        ['api', 'GET', '/analyze/:id'],
        ['api', 'GET', '/reports'],
        ['scan', 'page_scan', 'complete'],
        ['history', 'plan_changed', 'free to pro1'],
        ['event', 'help_search', null],
        ['event', 'page_view', '/dashboard/domains/1/visibility'],
      ]);
      expect(items[0].at).toMatch(/^\d{4}-\d\d-\d\dT.*Z$/);
      expect(JSON.stringify(items)).not.toContain('secret');
    });

    it('names the detail of each event, and nothing for the others', async () => {
      const user = await newUser();
      const events: [type: string, data: object, detail: string | null][] = [
        ['report_tab_viewed', { tab: 'fixes' }, 'fixes'],
        ['mcp_tool_call', { tool: 'get_report', ok: true, ms: 5 }, 'get_report'],
        ['mcp_tool_call', { tool: 'get_report', ok: false }, 'get_report, failed'],
        ['upgrade_prompt_shown', { feature: 'ai_bots' }, 'ai_bots'],
        ['fix_taken', { kind: 'list_copied' }, 'list_copied'],
        ['share_link_copied', { kind: 'page' }, 'page'],
        ['pdf_downloaded', { kind: 'site' }, 'site'],
        ['scan_started', { page: '/pricing' }, '/pricing'],
        ['checkout_started', { plan: 'pro1' }, 'pro1'],
        ['page_view', { path: '/https://secret.example' }, 'unknown page'],
        ['page_view', {}, null],
        // A row from before the catalog.
        ['scan_started', { url: 'https://secret.example', domain: 'secret.example' }, null],
        ['report_viewed', { reportId: 'r', url: 'secret' }, null],
      ];
      for (const [i, [type, data]] of events.entries()) await event(user, type, ago(20 - i), data);
      const items = (await timeline(user)).filter(({ kind }) => kind === 'event').reverse();
      expect(items.map(({ name, detail }) => [name, detail])).toEqual(
        events.map(([type, , detail]) => [type, detail]),
      );
    });

    it('has the first agent once, from the event or from its grant', async () => {
      const [old, fresh] = [await newUser(), await newUser()];
      await grant(old, ago(9), 'secret name');
      await grant(old, ago(8));
      await grant(fresh, ago(9), 'Claude Code');
      await event(fresh, 'agent_connected', ago(9), { client: 'claude_code' });
      const agents = async (id: string) =>
        (await timeline(id)).filter(({ name }) => name === 'agent_connected');
      expect(await agents(old)).toEqual([
        { at: expect.any(String), kind: 'event', name: 'agent_connected', detail: 'other' },
      ]);
      expect(await agents(fresh)).toMatchObject([{ detail: 'claude_code' }]);
    });

    it('is empty for an unknown account, and refuses an ID that is none', async () => {
      expect(await timeline('00000000-0000-4000-8000-000000000000')).toEqual([]);
      const res = await request(m.app).get('/api/admin/analytics/accounts/x/timeline');
      expect(res.status).toBe(400);
    });
  });

  describe('the routes', () => {
    it('refuse a wrong filter and have no old retention', async () => {
      for (const bad of ['week=2026-13-40', 'week=x', 'activated=maybe', 'feature=toString'])
        expect((await request(m.app).get(`/api/admin/analytics/accounts?${bad}`)).status).toBe(400);
      for (const name of [
        'overview',
        'funnel',
        'sources',
        'cohorts',
        'features',
        'plans',
        'accounts',
      ])
        expect([
          name,
          (await request(m.app).get(`/api/admin/analytics/${name}?range=x`)).status,
        ]).toEqual([name, 400]);
      for (const gone of ['retention', 'referrers', 'timeseries'])
        expect((await request(m.app).get(`/api/admin/analytics/${gone}`)).status).toBe(404);
    });
  });
});
