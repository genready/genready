import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { AiTrackingDb, DB_TESTS, OPEN_TIMEOUT_MS } from './helpers/aiTrackingDb';
import { addDays, todayUtc } from '../services/aiTracking/schedule';

// The cited page is not fetched in these tests.
vi.mock('../services/aiGaps/pageText', () => ({
  fetchPage: async () => ({ status: 200, text: 'The text of the page.' }),
  fetchPageForCheck: async () => ({ status: 200, text: 'The text of the page.' }),
}));

const LIMITS = {
  capUsd: 1_000_000,
  usdPer1k: 0.4,
  billingDay: 1,
  snapshotDailyCap: 1_000,
  snapshotMonthlyCapUsd: 1_000_000,
};

/**
 * The SQL filters of phase 3c: a paused site (domains.paused_at) does no paid
 * work. Each case has one paused and one active site. The tracking jobs work on
 * the whole table, so the file takes the shared lock (helpers/aiTrackingDb.ts).
 */
describe.skipIf(!DB_TESTS)('paused sites on a real database', { timeout: 60_000 }, () => {
  const t = new AiTrackingDb('paused-sites-db');

  beforeAll(() => t.open(), OPEN_TIMEOUT_MS);
  afterAll(() => t.close(), 60_000);

  const pause = (domainId: string) =>
    t.pool.query('UPDATE domains SET paused_at = NOW() WHERE id = $1', [domainId]);

  it('skips paused sites in the tracking planner, the gap build and the brief checks', async () => {
    const { planDueRuns } = await import('../services/aiTracking/queue');
    const { sitesDue } = await import('../services/aiGaps/build');
    const { checkBriefs } = await import('../services/aiGaps/prove');

    // Planner: due profiles with one prompt each.
    const planDay = '2001-03-05';
    const planNow = new Date('2001-03-05T10:00:00Z');
    const planned = async (name: string) => {
      const site = await t.site(name, { profileStatus: 'active', nextRunDate: planDay });
      await t.prompt(site.domainId);
      return site;
    };
    const planActive = await planned('plan-active');
    const planPaused = await planned('plan-paused');
    await pause(planPaused.domainId);
    await planDueRuns(planNow);
    const runsOf = async (domainId: string) =>
      Number(
        (
          await t.pool.query('SELECT COUNT(*) AS n FROM ai_tracking_runs WHERE domain_id = $1', [
            domainId,
          ])
        ).rows[0].n,
      );
    expect(await runsOf(planActive.domainId)).toBeGreaterThan(0);
    expect(await runsOf(planPaused.domainId)).toBe(0);
    await t.settleRuns();

    // Gap build: a site with a done run of yesterday.
    const now = new Date('2026-12-18T10:00:00Z');
    const today = todayUtc(now);
    const due = async (name: string) => {
      const site = await t.site(name, { profileStatus: 'active' });
      await t.citedRun(site.domainId, `${name}-seed`, { runDate: addDays(today, -1) });
      return site;
    };
    const gapActive = await due('gap-active');
    const gapPaused = await due('gap-paused');
    await pause(gapPaused.domainId);
    const dueIds = (await sitesDue(now, 10_000)).map((site) => site.domainId);
    expect(dueIds).toContain(gapActive.domainId);
    expect(dueIds).not.toContain(gapPaused.domainId);

    // Brief checks: one done brief per site.
    const brief = async (name: string) => {
      const site = await t.site(name);
      const { rows } = await t.pool.query(
        `INSERT INTO ai_briefs
           (domain_id, place_key, kind, prompt_ids, example_urls, content, status, done_at)
         VALUES ($1, $2, 'article', '{}', '{}', '{}', 'done', $3) RETURNING id`,
        [site.domainId, `https://${name}.example/a`, new Date('2026-12-10T10:00:00Z')],
      );
      return { site, id: rows[0].id as string };
    };
    const briefActive = await brief('brief-active');
    const briefPaused = await brief('brief-paused');
    await pause(briefPaused.site.domainId);
    await checkBriefs(now);
    const checks = async (id: string) =>
      (await t.pool.query('SELECT 1 FROM ai_brief_checks WHERE brief_id = $1', [id])).rowCount;
    expect(await checks(briefActive.id)).toBe(1);
    expect(await checks(briefPaused.id)).toBe(0);
  });

  it('retires the waiting runs of a paused site instead of claiming them', async () => {
    const { claimRuns } = await import('../services/aiTracking/queue');
    const now = new Date('2001-03-05T10:00:00Z');
    const site = await t.site('retire', { profileStatus: 'active' });
    const runDate = '2001-03-05';
    const own = [
      await t.run(site.domainId, { runDate }),
      await t.run(site.domainId, { runDate, kind: 'snapshot' }),
    ];
    await pause(site.domainId);

    const { runs } = await claimRuns(now, 100, LIMITS);
    const mine = new Set(own);
    expect(runs.filter((r) => mine.has(r.runId))).toEqual([]);
    for (const id of own) expect((await t.row(id)).status).toBe('skipped');
    const { releaseRuns } = await import('../services/aiTracking/queue');
    await releaseRuns(runs.map((r) => r.runId));
    await t.settleRuns();
  });

  it('does not start a snapshot for a paused site but still shows its snapshot', async () => {
    const { requestSnapshot, getSnapshotView } = await import('../services/aiTracking/snapshot');
    const withReport = async (name: string) => {
      const site = await t.site(name, { plan: 'free' });
      await t.pool.query(
        `INSERT INTO analysis_reports (user_id, url, status, markdown_content)
         VALUES ($1, $2, 'complete', 'We sell beans.')`,
        [site.userId, `https://www.${site.hostname}/about`],
      );
      return site;
    };
    const rowsOf = async (userId: string) =>
      (await t.pool.query('SELECT 1 FROM ai_snapshots WHERE user_id = $1', [userId])).rowCount;

    const paused = await withReport('snap-paused');
    await pause(paused.domainId);
    expect(await requestSnapshot(paused.userId, paused.domainId)).toBe('not_eligible');
    expect(await rowsOf(paused.userId)).toBe(0);

    // The same call starts the snapshot of an active site, so the filter is what stopped it.
    const active = await withReport('snap-active');
    expect(await requestSnapshot(active.userId, active.domainId)).toBe('queued');

    // The card of a paused site keeps showing its snapshot.
    await pause(active.domainId);
    expect((await getSnapshotView(active.userId, active.domainId)).status).toBe('queued');
  });
});
