import { describe, it, expect, vi } from 'vitest';
vi.mock('../db', () => ({ pool: {}, db: {} }));

import { chooseKeptSites, type SiteRow } from './siteLimit';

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
