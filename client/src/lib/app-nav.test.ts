import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AccountView } from '@shared/ee/agency';
import { appBreadcrumb, appNav, openSitePart, type AppNavGroup, type AppNavInput } from './app-nav';
import { SITE_PARTS, sitePath } from './app-paths';

const account = (over: Partial<AccountView> = {}): AccountView => ({
  role: 'owner',
  plan: 'pro1',
  off: false,
  agencyName: null,
  clientId: null,
  clientName: null,
  ...over,
});
const pro = { account: account(), hasCmsAccess: false, siteCount: 3, scanCount: 8 };
const agency = { ...pro, account: account({ plan: 'agency10' }) };

const nav = (over: Partial<AppNavInput> & { location: string }) => appNav({ ...pro, ...over });
const labels = (groups: AppNavGroup[]) =>
  groups.map(({ title, items }) => [title, items.map((i) => i.label)]);
/** The labels that are marked as the current page, in the whole menu. */
const current = (over: Partial<AppNavInput> & { location: string }) => {
  const { top, middle } = nav(over);
  return [...top, ...middle.flatMap((g) => g.items)].filter((i) => i.current).map((i) => i.label);
};

afterEach(() => vi.unstubAllEnvs());

describe('the menu of a site', () => {
  it('has the eight parts in four groups', () => {
    const { middle, area } = nav({ location: '/dashboard/domains/7/issues', siteId: '7' });
    expect(area).toBe('site');
    expect(labels(middle)).toEqual([
      [undefined, ['Overview']],
      ['Results', ['AI visibility', 'Google Search', 'AI bot visits']],
      ['Improve', ['Issues and fixes', 'Pages', 'Agent readiness']],
      [undefined, ['Site settings']],
    ]);
    expect(middle.flatMap((g) => g.items.map((i) => i.href))).toEqual(
      SITE_PARTS.map((part) => sitePath('7', part)),
    );
  });

  it('leaves out a hidden part, and the title of a group without parts', () => {
    const location = '/dashboard/domains/7';
    const bots = nav({ location, siteId: '7', hiddenParts: new Set(['bots']) });
    expect(labels(bots.middle)[1]).toEqual(['Results', ['AI visibility', 'Google Search']]);
    const all = new Set(SITE_PARTS.filter((p) => p !== 'overview'));
    expect(labels(nav({ location, siteId: '7', hiddenParts: all }).middle)).toEqual([
      [undefined, ['Overview']],
    ]);
  });
});

describe('the current page', () => {
  const IN_SITE = { siteId: '7' };
  it.each<[string, string, Partial<AppNavInput>?]>([
    ['/dashboard/domains/7', 'Overview', IN_SITE],
    ['/dashboard/domains/7/', 'Overview', IN_SITE],
    ['/dashboard/domains/7/analyze', 'Overview', IN_SITE],
    ['/dashboard/domains/7/visibility', 'AI visibility', IN_SITE],
    ['/dashboard/domains/7/search', 'Google Search', IN_SITE],
    ['/dashboard/domains/7/bots', 'AI bot visits', IN_SITE],
    ['/dashboard/domains/7/issues', 'Issues and fixes', IN_SITE],
    ['/Dashboard/Domains/7/Pages', 'Pages', IN_SITE],
    ['/dashboard/domains/7/agent-readiness', 'Agent readiness', IN_SITE],
    ['/dashboard/domains/7/settings', 'Site settings', IN_SITE],
    // The address of a hidden part opens Overview.
    ['/dashboard/domains/7/bots', 'Overview', { ...IN_SITE, hiddenParts: new Set(['bots']) }],
    ['/dashboard/report/a', 'Pages', IN_SITE],
    ['/dashboard/report/a', 'Overview', { ...IN_SITE, hiddenParts: new Set(['pages']) }],
    ['/dashboard/report/a', 'Page scans'],
    ['/dashboard/domains', 'Sites'],
    ['/dashboard/scans', 'Page scans'],
    ['/dashboard', 'Sites'],
    ['/dashboard', 'Sites', { siteCount: undefined }],
    ['/dashboard', 'Page scans', { siteCount: 0 }],
    ['/scheduled-scans', 'Schedules'],
    ['/clients', 'Clients', agency],
    ['/profile', 'Profile'],
    ['/profile/account', 'Profile'],
    ['/profile/password', 'Profile'],
    ['/profile/billing', 'Billing'],
    ['/profile/branding', 'Branding'],
    ['/api-keys', 'API keys'],
    ['/connected-apps', 'Connected apps'],
    ['/settings/team', 'Team', agency],
  ])('%s marks only %s', (location, label, over = {}) => {
    expect(current({ location, ...over })).toEqual([label]);
  });

  it('marks nothing on an address without a page', () => {
    expect(current({ location: '/dashboard/domains/7/nope', siteId: '7' })).toEqual([]);
    expect(current({ location: '/dashboard/nope' })).toEqual([]);
  });
});

describe('the top of the menu', () => {
  const top = (over: Partial<AppNavInput>) =>
    nav({ location: '/profile', ...over }).top.map((i) => [i.label, i.href, i.count]);

  it('has the two lists with their counts', () => {
    expect(top({})).toEqual([
      ['Sites', '/dashboard/domains', 3],
      ['Page scans', '/dashboard/scans', 8],
    ]);
  });

  it('starts with Page scans only when there is no site', () => {
    expect(top({ siteCount: 0 }).map(([label]) => label)).toEqual(['Page scans', 'Sites']);
    expect(top({ siteCount: undefined }).map(([label]) => label)).toEqual(['Sites', 'Page scans']);
  });
});

describe('the menu beside the lists', () => {
  const at = (over: Partial<AppNavInput>) => nav({ location: '/dashboard/scans', ...over });

  it('has Schedules, and Clients on an Agency plan', () => {
    expect(at({}).area).toBe('lists');
    expect(labels(at({}).middle)).toEqual([[undefined, ['Schedules']]]);
    expect(labels(at(agency).middle)).toEqual([[undefined, ['Schedules', 'Clients']]]);
  });

  it('stays the same on the pages of Schedules and Clients', () => {
    expect(at({ location: '/scheduled-scans' }).area).toBe('lists');
    expect(at({ ...agency, location: '/clients' }).area).toBe('lists');
  });
});

describe('the menu of the account', () => {
  const items = (over: Partial<AppNavInput> = {}) => {
    const { middle, area } = nav({ location: '/profile', ...over });
    expect(area).toBe('account');
    expect(middle.map((g) => g.title)).toEqual(['Account']);
    return middle[0].items.map((i) => i.label);
  };

  it('has the pages of the plan and the role', () => {
    const owner = ['Profile', 'Billing', 'Branding', 'API keys', 'Connected apps'];
    expect(items()).toEqual(owner);
    expect(items({ account: account({ role: 'member' }) })).not.toContain('Billing');
    expect(items(agency)).toEqual([...owner.slice(0, 2), 'Team', ...owner.slice(2)]);
  });

  it('ends with the staff page', () => {
    expect(items({ hasCmsAccess: true }).at(-1)).toBe('Content');
    expect(items({ hasCmsAccess: true, isAdmin: true }).at(-1)).toBe('Admin');
  });

  it('has no page that a self-hosted copy does not have', () => {
    vi.stubEnv('SELF_HOSTED', '1');
    expect(items({ ...agency, hasCmsAccess: true, isAdmin: true })).toEqual([
      'Profile',
      'API keys',
      'Connected apps',
      'Admin',
    ]);
    expect(labels(nav({ ...agency, location: '/dashboard/scans' }).middle)).toEqual([
      [undefined, ['Schedules']],
    ]);
  });
});

describe('openSitePart', () => {
  it('is undefined outside a site', () => {
    expect(openSitePart('/dashboard/domains')).toBeUndefined();
    expect(openSitePart('/profile')).toBeUndefined();
  });
});

describe('appBreadcrumb', () => {
  const site = { siteId: '7', siteName: 'example.com' };
  const sites = { label: 'Sites', href: '/dashboard/domains' };
  const host = { label: 'example.com', href: '/dashboard/domains/7' };
  const reportUrl = 'https://www.example.com/guides/water/';

  it('shows the way to a part of a site and ends with the open page', () => {
    expect(appBreadcrumb({ location: '/dashboard/domains/7', ...site })).toEqual([
      sites,
      { label: 'example.com' },
    ]);
    expect(appBreadcrumb({ location: '/dashboard/domains/7/issues', ...site })).toEqual([
      sites,
      host,
      { label: 'Issues and fixes' },
    ]);
    expect(appBreadcrumb({ location: '/dashboard/domains/7/analyze', ...site })).toEqual([
      sites,
      host,
      { label: 'Site scan' },
    ]);
  });

  it('puts a page report under the pages of its site, or under Page scans', () => {
    const location = '/dashboard/report/a';
    expect(appBreadcrumb({ location, reportUrl, ...site })).toEqual([
      sites,
      host,
      { label: 'Pages', href: '/dashboard/domains/7/pages' },
      { label: '/guides/water' },
    ]);
    expect(
      appBreadcrumb({ location, reportUrl, ...site, hiddenParts: new Set(['pages']) }),
    ).toEqual([sites, host, { label: '/guides/water' }]);
    // The name of the site stands before it already.
    expect(appBreadcrumb({ location, reportUrl: 'https://example.com/', ...site }).at(-1)).toEqual({
      label: 'Homepage',
    });
    const scans = { label: 'Page scans', href: '/dashboard/scans' };
    expect(appBreadcrumb({ location, reportUrl })).toEqual([
      scans,
      { label: 'example.com/guides/water' },
    ]);
    // The report is not loaded yet.
    expect(appBreadcrumb({ location })).toEqual([scans, { label: 'Page report' }]);
  });

  it('is empty on a list, an account page and an address without a page', () => {
    for (const location of ['/dashboard/domains', '/dashboard/scans', '/profile', '/dashboard']) {
      expect(appBreadcrumb({ location })).toEqual([]);
    }
    expect(appBreadcrumb({ location: '/dashboard/domains/7/nope', ...site })).toEqual([]);
  });
});
