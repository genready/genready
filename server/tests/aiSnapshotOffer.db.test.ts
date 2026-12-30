import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AiTrackingDb, DB_TESTS, OPEN_TIMEOUT_MS } from './helpers/aiTrackingDb';

/**
 * The click on a page report on a real database: one site and one snapshot, also
 * from 2 clicks at the same time, and a visitor's report that stays without an
 * owner. No job runs here, so nothing goes to the LLM or to cloro.
 */
vi.mock('../services/searchConsole/connections', async (original) => ({
  ...(await original<typeof import('../services/searchConsole/connections')>()),
  refreshAfterDomainAdded: () => undefined,
}));

describe.skipIf(!DB_TESTS)('the snapshot offer on a real database', { timeout: 60_000 }, () => {
  const t = new AiTrackingDb('ai-offer-db');
  let offers: typeof import('../services/aiTracking/snapshotOffer');
  let reportIds: string[] = [];

  beforeAll(async () => {
    await t.open();
    offers = await import('../services/aiTracking/snapshotOffer');
  }, OPEN_TIMEOUT_MS);
  beforeEach(() => {
    vi.stubEnv('CLORO_API_KEY', 'test');
    vi.stubEnv('AI_TRACKING_ENABLED', '1');
  });
  afterEach(async () => {
    vi.unstubAllEnvs();
    await t.pool.query('DELETE FROM analysis_reports WHERE id = ANY($1::uuid[])', [reportIds]);
    reportIds = [];
  });
  afterAll(() => t.close(), 60_000);

  /** A free account that has one removed site, so it has no live site. */
  const account = async (name: string) => {
    const site = await t.site(name, {
      plan: 'free',
      profile: false,
      verified: false,
      archived: true,
    });
    return {
      viewer: { ownerId: site.userId, plan: 'free', role: 'user', trialEndsAt: null },
      hostname: site.hostname,
    };
  };
  const report = async (hostname: string, userId: string | null = null) => {
    const { rows } = await t.pool.query(
      `INSERT INTO analysis_reports (user_id, url, status, markdown_content)
       VALUES ($1, $2, 'complete', 'We sell tea.') RETURNING id`,
      [userId, `https://www.${hostname}/tea`],
    );
    reportIds = [...reportIds, rows[0].id];
    return rows[0].id as string;
  };
  const count = async (text: string, id: string) =>
    Number((await t.pool.query(text, [id])).rows[0].n);
  const sites = (id: string) =>
    count('SELECT COUNT(*) AS n FROM domains WHERE user_id = $1 AND archived_at IS NULL', id);
  const snapshots = (id: string) =>
    count('SELECT COUNT(*) AS n FROM ai_snapshots WHERE user_id = $1', id);

  it('2 clicks at the same time and one later make 1 site and 1 snapshot', async () => {
    const { viewer, hostname } = await account('double');
    const id = await report(hostname);
    expect(await offers.readOffer(null, id)).toMatchObject({ state: 'sign_up', hostname });
    expect(await offers.readOffer(viewer, id)).toMatchObject({ state: 'available', site: null });
    const results = await Promise.all([
      offers.startOffer(viewer, id),
      offers.startOffer(viewer, id),
    ]);
    expect(results.map((r) => r?.offer.state)).toEqual(['queued', 'queued']);
    expect(await offers.startOffer(viewer, id)).toMatchObject({
      started: false,
      offer: { state: 'queued', site: { hostname } },
    });
    expect([await sites(viewer.ownerId), await snapshots(viewer.ownerId)]).toEqual([1, 1]);
  });

  it('a second account uses its own snapshot on the same report, which keeps no owner', async () => {
    const first = await account('first');
    const second = await account('second');
    const id = await report(first.hostname);
    for (const { viewer } of [first, second]) {
      expect((await offers.startOffer(viewer, id))?.offer.state).toBe('queued');
      expect(await snapshots(viewer.ownerId)).toBe(1);
    }
    const { rows } = await t.pool.query('SELECT user_id FROM analysis_reports WHERE id = $1', [id]);
    expect(rows).toEqual([{ user_id: null }]);
  });

  it('the one snapshot is used, so the report of another site names the first one', async () => {
    const { viewer, hostname } = await account('used');
    await offers.startOffer(viewer, await report(hostname));
    const other = await report(`shop.${hostname}`);
    expect(await offers.startOffer(viewer, other)).toMatchObject({
      started: false,
      offer: { state: 'other_site', site: { hostname } },
    });
    expect(await sites(viewer.ownerId)).toBe(1);
  });

  it('the report of another account and an unknown report start nothing', async () => {
    const mine = await account('mine');
    const theirs = await account('theirs');
    const id = await report(mine.hostname, theirs.viewer.ownerId);
    expect((await offers.startOffer(mine.viewer, id))?.offer.state).toBe('hidden');
    expect(await offers.startOffer(mine.viewer, '00000000-0000-4000-8000-000000000000')).toBeNull();
    expect(await sites(mine.viewer.ownerId)).toBe(0);
  });
});
