import { describe, it, expect, vi, beforeEach } from 'vitest';
const h = vi.hoisted(() => ({ query: vi.fn(), linkSoon: vi.fn(), committed: false }));
vi.mock('../db', () => ({ pool: {}, db: {} }));
vi.mock('./aiTracking/transaction', () => ({
  inTransaction: async (fn: (client: unknown) => Promise<unknown>) => {
    const result = await fn({ query: h.query });
    h.committed = true;
    return result;
  },
}));
vi.mock('./aiBots/linkSoon', () => ({ linkCloudflareSoon: h.linkSoon }));

import { applySiteLimit, chooseKeptSites, type SiteRow } from './siteLimit';

const day = (n: number) => new Date(Date.UTC(2026, 0, n));
const site = (n: number, pausedAt: Date | null = null): SiteRow => ({
  id: `s${n}`,
  createdAt: day(n),
  pausedAt,
});
const five = () => [1, 2, 3, 4, 5].map((n) => site(n));

describe('chooseKeptSites', () => {
  it('keeps all sites when the plan has no limit', () => {
    expect(chooseKeptSites(five(), ['s2'], null)).toEqual(new Set(['s1', 's2', 's3', 's4', 's5']));
  });

  it('keeps the picked sites when they fit', () => {
    expect(chooseKeptSites(five(), ['s2', 's4', 's5'], 3)).toEqual(new Set(['s2', 's4', 's5']));
  });

  it('falls back to the oldest sites without a pick', () => {
    expect(chooseKeptSites(five(), null, 3)).toEqual(new Set(['s1', 's2', 's3']));
  });

  it('falls back to the oldest sites when the pick does not fit', () => {
    expect(chooseKeptSites(five(), ['s3', 's4', 's5'], 1)).toEqual(new Set(['s1']));
  });

  it('ignores picked ids that are no longer live', () => {
    const kept = chooseKeptSites(five(), ['archived-id', 's3'], 2);
    expect(kept).toEqual(new Set(['s3', 's1']));
  });

  it('resumes paused sites oldest pause first on an upgrade', () => {
    const t1 = day(20);
    const t2 = day(21);
    // s1 and s2 are paused (s2 paused first); the pick is s3, s4, s5.
    const sites = [site(1, t2), site(2, t1), site(3), site(4), site(5)];
    expect(chooseKeptSites(sites, ['s3', 's4', 's5'], 4)).toEqual(
      new Set(['s3', 's4', 's5', 's2']),
    );
  });

  it('keeps a new unpaused site before paused ones', () => {
    const sites = [site(1, day(20)), site(2, day(21)), site(3)];
    expect(chooseKeptSites(sites, ['s2'], 2)).toEqual(new Set(['s2', 's3']));
  });

  it('without a pick keeps unpaused sites before paused ones', () => {
    // Limit 2: A and B active, C paused. A is archived (not passed in), D is new.
    const sites = [site(2), site(3, day(20)), site(4)];
    expect(chooseKeptSites(sites, null, 2)).toEqual(new Set(['s2', 's4']));
  });

  it('without a pick resumes the oldest pause first on an upgrade', () => {
    const sites = [site(1, day(21)), site(2, day(20)), site(3), site(4)];
    expect(chooseKeptSites(sites, null, 3)).toEqual(new Set(['s3', 's4', 's2']));
  });
});

describe('applySiteLimit: the Cloudflare link step', () => {
  /** An account on the internal plan (no site limit) with these sites. */
  const account = (pausedAt: (Date | null)[]) =>
    h.query.mockImplementation(async (text: string) => {
      if (text.includes('FROM users')) return { rows: [{ plan: 'internal', role: 'user' }] };
      if (!text.includes('FROM domains')) return { rows: [] };
      return {
        rows: pausedAt.map((paused_at, i) => ({ id: `s${i}`, created_at: day(i + 1), paused_at })),
      };
    });
  beforeEach(() => {
    vi.clearAllMocks();
    h.committed = false;
  });

  it('starts for a resumed site, after the commit', async () => {
    account([day(20), null]);
    let committedBefore = false;
    h.linkSoon.mockImplementation(() => void (committedBefore = h.committed));
    expect(await applySiteLimit('u1')).toEqual({ paused: [], resumed: ['s0'] });
    expect(h.linkSoon.mock.calls).toEqual([['u1']]);
    expect(committedBefore).toBe(true);
  });

  it('does not start when no site resumes', async () => {
    account([null]);
    await applySiteLimit('u1');
    expect(h.linkSoon).not.toHaveBeenCalled();
  });
});
