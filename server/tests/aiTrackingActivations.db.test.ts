import { describe, it, expect, beforeAll, afterEach, afterAll, vi } from 'vitest';
import { AiTrackingDb, DB_TESTS, OPEN_TIMEOUT_MS, type Site } from './helpers/aiTrackingDb';
import type { ProfileSaveBody } from '../../shared/aiVisibilityTypes';

/**
 * The SQL of the start limit: which starts of an account count in the 30 days,
 * the same site again, and the 2 callers that start a profile. The spend level
 * is mocked, because the real sums are global.
 */
type Spend = typeof import('../services/aiTracking/spend');
vi.mock('../services/aiTracking/spend', async (original) => ({
  ...(await original<Spend>()),
  getSpendStatus: async () => ({ level: 'ok', usedUsd: 0, capUsd: 100 }),
}));

const NOW = new Date('2001-03-05T10:00:00Z'); // a Monday
const TODAY = '2001-03-05';
const IN_WINDOW = '2001-02-04'; // 29 days before TODAY
const TOO_OLD = '2001-02-03'; // 30 days before TODAY

describe.skipIf(!DB_TESTS)(
  'ai tracking start limit on a real database',
  { timeout: 60_000 },
  () => {
    const t = new AiTrackingDb('ai-starts-db');
    let starts: typeof import('../services/aiTracking/activations');
    let profile: typeof import('../services/aiTracking/profile');

    beforeAll(async () => {
      await t.open();
      starts = await import('../services/aiTracking/activations');
      profile = await import('../services/aiTracking/profile');
    }, OPEN_TIMEOUT_MS);
    afterEach(() => t.settleRuns());
    afterAll(() => t.close(), 60_000);

    const body: ProfileSaveBody = {
      brandNames: ['GenReady'],
      country: 'BG',
      language: 'bg',
      prompts: [{ text: 'a prompt', searchQuery: 'a query', group: 'topic', source: 'user' }],
    };
    /** Another domain of the account, started on the day. */
    const startedOn = async (site: Site, name: string, day: string, o = {}) => {
      const domainId = await t.domain(site.userId, name, o);
      await t.run(domainId, { runDate: day, status: 'done' });
      return domainId;
    };
    const window = (site: Site) => starts.readStartWindow(t.pool, site.userId, site.domainId, NOW);
    const runsOf = async (site: Site) =>
      (
        await t.pool.query('SELECT COUNT(*)::int AS n FROM ai_tracking_runs WHERE domain_id = $1', [
          site.domainId,
        ])
      ).rows[0].n;
    const profileOf = async (site: Site) =>
      (
        await t.pool.query(
          'SELECT status, next_run_date::text AS next_run_date FROM ai_tracking_profiles WHERE domain_id = $1',
          [site.domainId],
        )
      ).rows[0];

    it('counts the first track run of each other domain of the account in the 30 days', async () => {
      const site = await t.site('count');
      await startedOn(site, 'count-a', IN_WINDOW);
      await startedOn(site, 'count-b', TODAY, { archived: true }); // a deleted site still counts
      await startedOn(site, 'count-old', TOO_OLD);
      const late = await startedOn(site, 'count-late', TOO_OLD);
      await t.run(late, { runDate: TODAY, status: 'done' }); // only its first run counts
      const snap = await t.domain(site.userId, 'count-snap');
      await t.run(snap, { runDate: TODAY, kind: 'snapshot', status: 'done' });
      const other = await t.site('count-other');
      await t.run(other.domainId, { runDate: TODAY, status: 'done' });

      expect(await window(site)).toEqual({ startDays: [IN_WINDOW, TODAY], sameHost: false });
    });

    it('an active profile without runs counts as a start of today', async () => {
      const site = await t.site('norun');
      const active = await t.domain(site.userId, 'norun-a');
      await t.pool.query(
        `INSERT INTO ai_tracking_profiles (domain_id, status, schedule, slot_minute) VALUES ($1, 'active', 'mwf', 0)`,
        [active],
      );
      expect((await window(site)).startDays).toEqual([TODAY]);
      // Deleted before its first run: it never gets runs, so it must not count forever.
      await t.pool.query('UPDATE domains SET archived_at = NOW() WHERE id = $1', [active]);
      expect((await window(site)).startDays).toEqual([]);
    });

    it('knows the same site of the account that started in the 30 days', async () => {
      const site = await t.site('again');
      expect((await window(site)).sameHost).toBe(false);
      await startedOn(site, 'again-old', TOO_OLD, { archived: true, hostname: site.hostname });
      expect((await window(site)).sameHost).toBe(false);
      await startedOn(site, 'again-new', IN_WINDOW, { archived: true, hostname: site.hostname });
      expect((await window(site)).sameHost).toBe(true);
    });

    it('at the limit the save keeps the draft, and the waiting job does not start it', async () => {
      const site = await t.site('full'); // pro: 3 sites + 2
      for (const name of ['a', 'b', 'c', 'd', 'e'])
        await startedOn(site, `full-${name}`, IN_WINDOW);
      expect(await profile.saveProfile(site.userId, site.domainId, body, NOW)).toEqual({
        status: 'draft',
        activated: false,
      });
      await profile.activateWaitingProfiles(NOW);
      expect(await profileOf(site)).toMatchObject({ status: 'draft' });
      expect(await runsOf(site)).toBe(0);
      expect(await starts.startBlockOf(site.userId, site.domainId, NOW)).toEqual({
        limit: 5,
        nextStart: '2001-03-06',
      });

      // The next day the oldest start leaves the window, and the job starts the site.
      const next = new Date('2001-03-06T10:00:00Z');
      expect(await starts.startBlockOf(site.userId, site.domainId, next)).toBeNull();
      await profile.activateWaitingProfiles(next);
      expect(await profileOf(site)).toMatchObject({ status: 'active' });
    });

    it('the same site again starts without the runs of the first day', async () => {
      const site = await t.site('readd');
      await startedOn(site, 'readd-old', IN_WINDOW, { archived: true, hostname: site.hostname });
      expect(await profile.saveProfile(site.userId, site.domainId, body, NOW)).toEqual({
        status: 'active',
        activated: true,
      });
      expect(await runsOf(site)).toBe(0);
      expect(await profileOf(site)).toMatchObject({
        status: 'active',
        next_run_date: '2001-03-07',
      });
    });
  },
);
