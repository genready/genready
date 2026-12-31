import { describe, it, expect, beforeAll, beforeEach, afterEach, afterAll, vi } from 'vitest';
import { AiTrackingDb, DB_TESTS, OPEN_TIMEOUT_MS, type Site } from './helpers/aiTrackingDb';
import type { ProfileSaveBody } from '../../shared/aiVisibilityTypes';

/**
 * The SQL of the profile store and of the setup inputs that the mocked suite
 * cannot prove: row locks with 2 saves at the same time, prompt ids of another
 * domain, the activation and its runs in one transaction. See
 * helpers/aiTrackingDb.ts for the guard and the lock. The spend level is
 * mocked, because the real sums are global.
 */
type Spend = typeof import('../services/aiTracking/spend');
const spend = vi.hoisted(() => ({ level: 'ok' }));
vi.mock('../services/aiTracking/spend', async (original) => ({
  ...(await original<Spend>()),
  getSpendStatus: async () => ({ level: spend.level, usedUsd: 0, capUsd: 100 }),
}));

const NOW = new Date('2001-03-05T10:00:00Z'); // a Monday
const TODAY = '2001-03-05';

describe.skipIf(!DB_TESTS)('ai tracking profile on a real database', { timeout: 60_000 }, () => {
  const t = new AiTrackingDb('ai-profile-db');
  let profile: typeof import('../services/aiTracking/profile');
  let setupInputs: typeof import('../services/aiTracking/setupInputs');

  beforeAll(async () => {
    await t.open();
    profile = await import('../services/aiTracking/profile');
    setupInputs = await import('../services/aiTracking/setupInputs');
  }, OPEN_TIMEOUT_MS);
  beforeEach(() => void (spend.level = 'ok'));
  afterEach(() => t.settleRuns());
  afterAll(() => t.close(), 60_000);

  const prompts = (label: string, n: number): ProfileSaveBody['prompts'] =>
    Array.from({ length: n }, (_, i) => ({
      text: `${label} ${i}`,
      searchQuery: `${label} q${i}`,
      group: 'topic',
      source: 'site_content',
    }));
  const body = (list: ProfileSaveBody['prompts'], brandNames = ['GenReady']): ProfileSaveBody => ({
    brandNames,
    country: 'BG',
    language: 'bg',
    prompts: list,
  });
  const save = (site: Site, b: ProfileSaveBody) =>
    profile.saveProfile(site.userId, site.domainId, b, NOW);
  const allPrompts = async (site: Site) =>
    (
      await t.pool.query(
        'SELECT * FROM ai_tracking_prompts WHERE domain_id = $1 ORDER BY text, created_at',
        [site.domainId],
      )
    ).rows as Record<string, any>[];
  const active = async (site: Site) =>
    (await allPrompts(site)).filter((p) => p.kind === 'track' && p.retired_at === null);
  const profileOf = async (site: Site) =>
    (
      await t.pool.query(
        'SELECT *, next_run_date::text AS next_run_date FROM ai_tracking_profiles WHERE domain_id = $1',
        [site.domainId],
      )
    ).rows[0] as Record<string, any> | undefined;
  const runDays = async (site: Site) =>
    (
      await t.pool.query(
        `SELECT run_date::text AS day, COUNT(*)::int AS n FROM ai_tracking_runs
         WHERE domain_id = $1 GROUP BY run_date`,
        [site.domainId],
      )
    ).rows;

  it('the first save makes the profile, activates it and creates the runs of today', async () => {
    const site = await t.site('first', { profile: false });
    expect(await save(site, body(prompts('first', 2)))).toEqual({
      status: 'active',
      activated: true,
    });
    const row = (await profileOf(site))!;
    expect(row).toMatchObject({ status: 'active', brand_names: ['GenReady'], country: 'BG' });
    expect(row.reviewed_at).toEqual(NOW);
    expect(row.next_run_date).toBe(row.schedule === 'mwf' ? '2001-03-07' : '2001-03-06');
    expect(await runDays(site)).toEqual([{ day: TODAY, n: 8 }]);

    // The same body again: no new rows, no new runs.
    const before = await allPrompts(site);
    expect(await save(site, body(prompts('first', 2)))).toEqual({
      status: 'active',
      activated: false,
    });
    expect(await allPrompts(site)).toEqual(before);
    expect(await runDays(site)).toEqual([{ day: TODAY, n: 8 }]);
  });

  it('an unchanged prompt keeps its row, an edited one is retired and inserted again', async () => {
    const site = await t.site('edit');
    await save(site, body(prompts('edit', 3)));
    const [keep, edit] = await active(site);
    await save(
      site,
      body([
        { ...prompts('edit', 1)[0], id: keep.id, source: 'user' },
        { ...prompts('edit', 2)[1], id: edit.id, searchQuery: 'changed', source: 'user' },
      ]),
    );
    const now = await active(site);
    expect(now).toHaveLength(2);
    expect(now[0]).toEqual(keep);
    expect(now[1]).toMatchObject({ text: 'edit 1', search_query: 'changed', source: 'user' });
    expect(now[1].id).not.toBe(edit.id);
    expect((await allPrompts(site)).filter((p) => p.retired_at !== null)).toHaveLength(2);
  });

  it('a save that changes only the group keeps the row and updates its group', async () => {
    const site = await t.site('group');
    const list = prompts('group', 3);
    await save(site, body(list));
    const before = await active(site);
    await save(
      site,
      body([
        { ...list[0], group: 'best', source: 'user' },
        // No brand name in the text, so the server does not store "branded".
        { ...list[1], group: 'branded', source: 'user' },
        list[2],
      ]),
    );
    expect(await allPrompts(site)).toEqual([{ ...before[0], group: 'best' }, before[1], before[2]]);
  });

  it('a save of a paused profile keeps it paused and makes no runs', async () => {
    const site = await t.site('paused', { profileStatus: 'paused' });
    expect(await save(site, body(prompts('paused', 2)))).toEqual({
      status: 'paused',
      activated: false,
    });
    expect(await profile.activateWaitingProfiles(NOW)).toBe(0);
    expect(await profileOf(site)).toMatchObject({ status: 'paused', next_run_date: null });
    expect(await active(site)).toHaveLength(2);
    expect(await runDays(site)).toEqual([]);
  });

  it('a new brand name retires the rows whose branded flag changes', async () => {
    const site = await t.site('brand');
    const list = prompts('Acme tools', 1).concat(prompts('other tools', 1));
    await save(site, body(list));
    const before = await active(site);
    await save(site, body(list, ['GenReady', 'Acme']));
    const after = await active(site);
    expect(after.map((p) => [p.text, p.branded, p.group])).toEqual([
      ['Acme tools 0', true, 'branded'],
      ['other tools 0', false, 'topic'],
    ]);
    expect(after[0].id).not.toBe(before[0].id);
    expect(after[1].id).toBe(before[1].id);
  });

  it('prompt ids of another domain and of a snapshot are never read or changed', async () => {
    const mine = await t.site('mine');
    const other = await t.site('other');
    await save(other, body(prompts('other', 1)));
    const snapshotId = await t.prompt(mine.domainId, 'snapshot');
    const foreign = await allPrompts(other);
    await save(
      mine,
      body([
        { ...prompts('other', 1)[0], id: foreign[0].id },
        { ...prompts('mine', 1)[0], id: snapshotId },
      ]),
    );
    expect(await allPrompts(other)).toEqual(foreign);
    const saved = await active(mine);
    expect(saved.map((p) => p.text)).toEqual(['mine 0', 'other 0']);
    expect(saved.map((p) => p.id)).not.toContain(foreign[0].id);
    const snapshot = (await allPrompts(mine)).find((p) => p.id === snapshotId)!;
    expect(snapshot).toMatchObject({ kind: 'snapshot', text: 'the prompt', retired_at: null });

    for (const [userId, site] of [
      [mine.userId, other],
      [other.userId, mine],
    ] as const) {
      await expect(
        profile.saveProfile(userId, site.domainId, body(prompts('x', 1)), NOW),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    }
    expect(await allPrompts(other)).toEqual(foreign);
  });

  it('two saves at the same time leave one full set of 25, never more', async () => {
    for (const exists of [false, true]) {
      const site = await t.site(`race-${exists}`, { profile: exists });
      const out = await Promise.all([
        save(site, body(prompts('a', 25))),
        save(site, body(prompts('b', 25))),
      ]);
      expect(out.filter((o) => o.activated)).toHaveLength(1);
      const rows = await active(site);
      expect(rows).toHaveLength(25);
      expect(new Set(rows.map((p) => p.text[0])).size).toBe(1);
    }
  });

  it('refuses 6 branded prompts and an archived domain, and saves nothing', async () => {
    const site = await t.site('refuse', { profile: false });
    await expect(save(site, body(prompts('GenReady', 6)))).rejects.toMatchObject({
      code: 'TOO_MANY_BRANDED',
    });
    expect(await profileOf(site)).toBeUndefined();
    const archived = await t.site('archived', { profile: false, archived: true });
    await expect(save(archived, body(prompts('x', 1)))).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
    expect(await profileOf(archived)).toBeUndefined();
  });

  it('waiting profiles start once when the spend is ok, also with 2 callers', async () => {
    const site = await t.site('wait');
    const free = await t.site('wait-free', { plan: 'free' });
    const unverified = await t.site('wait-unverified', { verified: false });
    const notReviewed = await t.site('wait-not-reviewed');
    await t.prompt(notReviewed.domainId);
    spend.level = 'high';
    for (const s of [site, free, unverified]) {
      expect(await save(s, body(prompts('wait', 2)))).toEqual({
        status: 'draft',
        activated: false,
      });
    }
    expect(await profile.activateWaitingProfiles(NOW)).toBe(0);
    expect(await profileOf(site)).toMatchObject({ status: 'draft', next_run_date: null });

    spend.level = 'ok';
    const counts = await Promise.all([
      profile.activateWaitingProfiles(NOW),
      profile.activateWaitingProfiles(NOW),
    ]);
    expect(counts[0] + counts[1]).toBe(1);
    expect(await profileOf(site)).toMatchObject({ status: 'active', next_run_date: '2001-03-07' });
    expect(await runDays(site)).toEqual([{ day: TODAY, n: 8 }]);
    for (const s of [free, unverified, notReviewed]) {
      expect((await profileOf(s))!.status).toBe('draft');
      expect(await runDays(s)).toEqual([]);
    }
  });

  it('the consent makes a draft that is not reviewed, and keeps an existing profile', async () => {
    const site = await t.site('consent', { profile: false });
    await profile.recordSearchConsoleConsent(site.domainId, NOW);
    expect(await profileOf(site)).toMatchObject({
      status: 'draft',
      reviewed_at: null,
      search_console_consent_at: NOW,
    });
    await save(site, body(prompts('consent', 1)));
    const later = new Date('2001-03-06T00:00:00Z');
    await profile.recordSearchConsoleConsent(site.domainId, later);
    expect(await profileOf(site)).toMatchObject({
      status: 'active',
      brand_names: ['GenReady'],
      search_console_consent_at: later,
    });
  });

  it('collects the pages of the latest complete site analysis, else the latest page report', async () => {
    const site = await t.site('inputs');
    const read = () =>
      setupInputs.collectSetupInputs(site.userId, site.domainId, { useSearchConsole: false });
    const url = `https://www.${site.hostname}`;
    const source = () => setupInputs.describeSetupSource(site.userId, site.domainId);
    const report = async (
      path: string,
      text: string | null,
      createdAt: string,
      status = 'complete',
    ) =>
      (
        await t.pool.query(
          `INSERT INTO analysis_reports (user_id, url, status, markdown_content, created_at)
           VALUES ($1, $2, $3, $4, $5) RETURNING id`,
          [site.userId, url + path, status, text, createdAt],
        )
      ).rows[0].id as string;
    expect((await read()).pages).toEqual([]);
    expect(await source()).toEqual({ kind: 'none', day: null, pages: [] });
    const about = await report('/about', 'x'.repeat(2000), '2001-01-02');
    const home = await report('/', 'Home text', '2001-01-01');
    await report('/new', 'half done', '2001-01-03', 'processing');
    expect((await read()).pages).toEqual([{ url: `${url}/about`, excerpt: 'x'.repeat(1500) }]);
    expect(await source()).toEqual({
      kind: 'page_report',
      day: '2001-01-02',
      pages: [`${url}/about`],
    });

    for (const [status, completedAt, reports] of [
      [
        'complete',
        '2001-01-05',
        [
          ['/about', about, '1.0'],
          ['/', home, '3.0'],
        ],
      ],
      ['complete', '2001-01-04', [['/about', about, '1.0']]],
      ['analyzing', null, [['/about', about, '1.0']]],
    ] as const) {
      const { rows } = await t.pool.query(
        `INSERT INTO site_analyses (domain_id, user_id, status, completed_at)
         VALUES ($1, $2, $3, $4) RETURNING id`,
        [site.domainId, site.userId, status, completedAt],
      );
      for (const [path, reportId, weight] of reports) {
        await t.pool.query(
          `INSERT INTO site_analysis_pages (site_analysis_id, analysis_report_id, url, page_type, weight, status)
           VALUES ($1, $2, $3, 'other', $4, 'complete')`,
          [rows[0].id, reportId, url + path, weight],
        );
      }
    }
    expect((await read()).pages.map((p) => p.url)).toEqual([`${url}/`, `${url}/about`]);
    expect(Object.keys((await read()).pages[0]).sort()).toEqual(['excerpt', 'url']);
    expect(await source()).toEqual({
      kind: 'site_analysis',
      day: '2001-01-05',
      pages: [`${url}/`, `${url}/about`],
    });

    // More pages than the setup reads: all can be chosen, the first 10 are read without a choice.
    const extra = Array.from({ length: 11 }, (_, i) => `/p${i + 1}`);
    for (const path of extra) {
      const reportId = await report(path, `Text of ${path}`, '2001-01-01');
      await t.pool.query(
        `INSERT INTO site_analysis_pages (site_analysis_id, analysis_report_id, url, page_type, weight, status)
         SELECT id, $2, $3, 'other', '0.5', 'complete' FROM site_analyses
         WHERE domain_id = $1 AND completed_at = '2001-01-05'`,
        [site.domainId, reportId, url + path],
      );
    }
    expect((await source()).pages).toHaveLength(13);
    expect((await read()).pages).toHaveLength(10);
    const pick = async (pages: string[]) =>
      (
        await setupInputs.collectSetupInputs(site.userId, site.domainId, {
          useSearchConsole: false,
          pages,
        })
      ).pages.map((p) => p.url);
    expect(await pick([`${url}/p11`, `${url}/about`])).toEqual([`${url}/about`, `${url}/p11`]);
    expect(await pick(['https://other.example/'])).toEqual([]);
  });
});
