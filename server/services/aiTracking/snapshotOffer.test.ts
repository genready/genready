import { beforeEach, describe, expect, it, vi } from 'vitest';

/** Which card a reader of a page report gets, and what the click does. The SQL is proven in server/tests/aiSnapshotOffer.db.test.ts. */
const h = vi.hoisted(() => ({
  query: vi.fn(),
  listDomainsForUser: vi.fn(),
  verifiedHolderOf: vi.fn(),
  ensureDomainForUser: vi.fn(),
  refreshAfterDomainAdded: vi.fn(),
  requestSnapshot: vi.fn(),
  getSnapshotView: vi.fn(),
  selfHosted: false,
  trackingState: 'enabled',
}));
vi.mock('../../db', () => ({ pool: { query: h.query }, db: {} }));
vi.mock('../../../shared/selfHost', async (original) => ({
  ...(await original<typeof import('../../../shared/selfHost')>()),
  isSelfHosted: () => h.selfHosted,
}));
vi.mock('./config', () => ({ aiTrackingState: () => h.trackingState }));
vi.mock('./queue', () => ({
  hasTracking: ({ plan }: { plan: string | null }) => !!plan && plan !== 'free',
}));
vi.mock('../domainService', () => ({
  normalizeHostname: (url: string) => new URL(url).hostname.toLowerCase().replace(/^www\./, ''),
  listDomainsForUser: h.listDomainsForUser,
  verifiedHolderOf: h.verifiedHolderOf,
  ensureDomainForUser: h.ensureDomainForUser,
}));
vi.mock('../searchConsole/connections', () => ({
  refreshAfterDomainAdded: h.refreshAfterDomainAdded,
}));
vi.mock('./snapshot', () => ({
  requestSnapshot: h.requestSnapshot,
  getSnapshotView: h.getSnapshotView,
}));

import { readOffer, startOffer } from './snapshotOffer';

const NOW = new Date('2026-12-30T10:00:00Z');
const FREE = { ownerId: 'u1', plan: 'free', role: 'user', trialEndsAt: null };
const SITE = { id: 'd1', hostname: 'example.com', pausedAt: null };
const OTHER = { id: 'd2', hostname: 'other.com', pausedAt: null };

interface World {
  /** Null: no such report. */
  report?: Record<string, unknown> | null;
  snapshot?: Record<string, unknown> | null;
  sites?: unknown[];
  view?: string;
}
function world(w: World = {}) {
  h.query.mockImplementation(async (text: string) => {
    if (text.includes('FROM analysis_reports')) {
      const row = {
        url: 'https://www.example.com/pricing',
        status: 'complete',
        user_id: null,
        has_text: true,
        ...w.report,
      };
      return { rows: w.report === null ? [] : [row] };
    }
    if (text.includes('FROM ai_snapshots')) return { rows: w.snapshot ? [w.snapshot] : [] };
    throw new Error(`unexpected query: ${text}`);
  });
  h.listDomainsForUser.mockResolvedValue(w.sites ?? []);
  h.getSnapshotView.mockResolvedValue({ status: w.view ?? 'queued', answers: 20, mentioned: 2 });
}
const snapshotRow = (over: Record<string, unknown> = {}) => ({
  status: 'queued',
  hostname: 'example.com',
  domain_id: 'd1',
  removed: false,
  ...over,
});
const state = async (viewer: typeof FREE | null = FREE) => (await readOffer(viewer, 'r1'))?.state;

beforeEach(() => {
  for (const mock of Object.values(h)) if (typeof mock === 'function') mock.mockReset();
  h.selfHosted = false;
  h.trackingState = 'enabled';
  h.verifiedHolderOf.mockResolvedValue(null);
  world();
});

describe('readOffer', () => {
  it('is null for a report that does not exist', async () => {
    world({ report: null });
    expect(await readOffer(FREE, 'r1')).toBeNull();
  });

  it('a visitor signs up first, for a report without an owner', async () => {
    expect(await readOffer(null, 'r1')).toEqual({
      state: 'sign_up',
      hostname: 'example.com',
      site: null,
      view: null,
    });
  });

  it('a free account can start on a report of its own or of nobody', async () => {
    for (const user_id of [null, 'u1']) {
      for (const sites of [[], [SITE]]) {
        world({ report: { user_id }, sites });
        expect(await state()).toBe('available');
      }
    }
  });

  it('is hidden when no snapshot can start from the report', async () => {
    const reports = [
      { user_id: 'u2' },
      { status: 'processing' },
      { status: 'failed' },
      { has_text: false },
      { url: 'not a url' },
    ];
    for (const report of reports) {
      world({ report });
      expect(await state(), JSON.stringify(report)).toBe('hidden');
      expect(await state(null), JSON.stringify(report)).toBe('hidden');
    }
  });

  it('is hidden for a paid account, a self-hosted copy and while tracking is off', async () => {
    expect(await state({ ...FREE, plan: 'pro1' })).toBe('hidden');
    h.selfHosted = true;
    expect(await state()).toBe('hidden');
    expect(await state(null)).toBe('hidden');
    h.selfHosted = false;
    for (const off of ['disabled', 'not_configured']) {
      h.trackingState = off;
      expect(await state()).toBe('hidden');
      expect(await state(null)).toBe('hidden');
    }
  });

  it('shows the snapshot of this site: waiting, running and done', async () => {
    for (const status of ['queued', 'running', 'done']) {
      world({ snapshot: snapshotRow({ status }), sites: [SITE], view: status });
      const offer = await readOffer(FREE, 'r1');
      expect(offer).toMatchObject({ state: status, site: { id: 'd1', hostname: 'example.com' } });
      // Only a finished result goes out: the counts of a running one change.
      expect(offer!.view === null).toBe(status !== 'done');
    }
  });

  it('a failed snapshot is hidden, also when its site is removed', async () => {
    for (const sites of [[SITE], []]) {
      world({ snapshot: snapshotRow({ status: 'failed' }), sites, view: 'failed' });
      expect(await state()).toBe('hidden');
    }
  });

  it('names the other site when the snapshot is used there', async () => {
    const snapshot = snapshotRow({ hostname: 'other.com', domain_id: 'd2', status: 'done' });
    world({ snapshot, sites: [OTHER] });
    expect(await readOffer(FREE, 'r1')).toMatchObject({
      state: 'other_site',
      site: { id: 'd2', hostname: 'other.com' },
      view: null,
    });
    // The other site is removed, and its snapshot stays used.
    world({ snapshot: { ...snapshot, removed: true }, sites: [] });
    expect(await readOffer(FREE, 'r1')).toMatchObject({ state: 'other_site', site: null });
  });

  it('a waiting snapshot of a removed site used nothing, so this site can start', async () => {
    world({ snapshot: snapshotRow({ hostname: 'other.com', domain_id: 'd2', removed: true }) });
    expect(await state()).toBe('available');
  });

  it('names the other site when it holds the one place of the plan', async () => {
    world({ sites: [OTHER] });
    expect(await readOffer(FREE, 'r1')).toMatchObject({
      state: 'other_site',
      site: { id: 'd2', hostname: 'other.com' },
    });
  });

  it('a paused site is hidden, because it starts no paid work', async () => {
    world({ sites: [{ ...SITE, pausedAt: NOW }] });
    expect(await state()).toBe('hidden');
  });

  it('says that another account has verified the site', async () => {
    h.verifiedHolderOf.mockResolvedValue('u2');
    expect(await state()).toBe('taken');
  });

  it('never writes', async () => {
    await readOffer(FREE, 'r1');
    expect(h.ensureDomainForUser).not.toHaveBeenCalled();
    expect(h.requestSnapshot).not.toHaveBeenCalled();
  });
});

describe('startOffer', () => {
  const start = () => startOffer(FREE, 'r1', NOW);

  it('adds the site and asks for the snapshot of the report', async () => {
    h.ensureDomainForUser.mockResolvedValue({ ok: true, created: true, domain: SITE });
    h.requestSnapshot.mockImplementation(async () => {
      world({ snapshot: snapshotRow(), sites: [SITE] });
      return 'queued';
    });
    expect(await start()).toMatchObject({ started: true, offer: { state: 'queued' } });
    expect(h.ensureDomainForUser).toHaveBeenCalledWith({
      userId: 'u1',
      plan: 'free',
      trialEndsAt: null,
      hostname: 'example.com',
    });
    expect(h.requestSnapshot).toHaveBeenCalledWith('u1', 'd1', NOW, 'r1');
    expect(h.refreshAfterDomainAdded).toHaveBeenCalledWith('u1');
  });

  it('a site that is there already is not refreshed again', async () => {
    h.ensureDomainForUser.mockResolvedValue({ ok: true, created: false, domain: SITE });
    h.requestSnapshot.mockResolvedValue('queued');
    await start();
    expect(h.refreshAfterDomainAdded).not.toHaveBeenCalled();
  });

  it('in every other state it changes nothing and answers the state', async () => {
    world({ sites: [OTHER] });
    expect(await start()).toMatchObject({ started: false, offer: { state: 'other_site' } });
    world({ report: { user_id: 'u2' } });
    expect(await start()).toMatchObject({ started: false, offer: { state: 'hidden' } });
    world({ report: null });
    expect(await start()).toBeNull();
    expect(h.ensureDomainForUser).not.toHaveBeenCalled();
    expect(h.requestSnapshot).not.toHaveBeenCalled();
  });

  it('when another request takes the place first, it answers the new state', async () => {
    h.ensureDomainForUser.mockImplementation(async () => {
      world({ sites: [OTHER] });
      return { ok: false, reason: 'limit_reached' };
    });
    expect(await start()).toMatchObject({ started: false, offer: { state: 'other_site' } });
    expect(h.requestSnapshot).not.toHaveBeenCalled();
  });
});
