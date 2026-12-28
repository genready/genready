import type { AccountView } from '@shared/ee/agency';
import { isHiddenPage } from '@shared/selfHostPages';
import { isSitePartName } from '@shared/siteParts';
import { showBillingLink, showTeamLink } from '@/ee/lib/account-nav';
import {
  reportIdIn,
  SCANS_PATH,
  siteIdIn,
  sitePath,
  SITES_PATH,
  type SitePart,
} from '@/lib/app-paths';
import { reportRowLabel } from '@/lib/sidebar-report-label';

export type AppNavId =
  | SitePart
  | 'sites'
  | 'scans'
  | 'schedules'
  | 'clients'
  | 'profile'
  | 'billing'
  | 'team'
  | 'branding'
  | 'api-keys'
  | 'connected-apps'
  | 'staff';

/** The menu of the app: one list for the sidebar, the phone and the breadcrumb. */
export interface AppNavItem {
  /** What the entry is, also when its text changes. The sidebar has an icon for each. */
  id: AppNavId;
  href: string;
  label: string;
  current: boolean;
  count?: number;
}

export interface AppNavGroup {
  title?: string;
  items: AppNavItem[];
}

export interface AppNavInput {
  location: string;
  account: AccountView | null;
  hasCmsAccess: boolean;
  /** An editor has the same staff page, under the name Content. */
  isAdmin?: boolean;
  siteCount?: number;
  scanCount?: number;
  /** The site of the open page: from the address, or the site of the open report. */
  siteId?: string;
  hiddenParts?: ReadonlySet<SitePart>;
}

export interface AppNav {
  top: AppNavItem[];
  middle: AppNavGroup[];
  area: 'site' | 'lists' | 'account';
}

const PART_LABELS: Record<SitePart, string> = {
  overview: 'Overview',
  visibility: 'AI visibility',
  search: 'Google Search',
  bots: 'AI bot visits',
  issues: 'Issues and fixes',
  pages: 'Pages',
  'agent-readiness': 'Agent readiness',
  settings: 'Site settings',
};

const PART_GROUPS: readonly { title?: string; parts: readonly SitePart[] }[] = [
  { parts: ['overview'] },
  { title: 'Results', parts: ['visibility', 'search', 'bots'] },
  { title: 'Improve', parts: ['issues', 'pages', 'agent-readiness'] },
  { parts: ['settings'] },
];

const NONE: ReadonlySet<SitePart> = new Set();

const SCHEDULES_PATH = '/scheduled-scans';
const CLIENTS_PATH = '/clients';
const PROFILE_PATH = '/profile';
const ACCOUNT_PATHS: readonly string[] = [
  PROFILE_PATH,
  '/settings/team',
  '/api-keys',
  '/connected-apps',
];

export function sitePartLabel(part: SitePart): string {
  return PART_LABELS[part];
}

/** The router ignores the case and a slash at the end, so the menu does too. */
function normal(location: string): string {
  return location.toLowerCase().replace(/(.)\/+$/, '$1');
}

const isAtOrBelow = (path: string, page: string): boolean =>
  path === page || path.startsWith(`${page}/`);

/**
 * The part of the site that the open page belongs to. The address of a hidden
 * part opens Overview. Undefined outside a site and on an address without a page.
 */
export function openSitePart(
  location: string,
  hiddenParts: ReadonlySet<SitePart> = NONE,
): SitePart | undefined {
  const part = partInAddress(location);
  return part && hiddenParts.has(part) ? 'overview' : part;
}

function partInAddress(location: string): SitePart | undefined {
  if (reportIdIn(location)) return 'pages';
  if (!siteIdIn(location)) return undefined;
  const [segment, ...more] = normal(location).split('/').slice(4);
  if (more.length > 0) return undefined;
  if (!segment || segment === 'analyze') return 'overview';
  return isSitePartName(segment) ? (segment as SitePart) : undefined;
}

function areaOf(path: string, siteId: string | undefined): AppNav['area'] {
  if (siteId && (siteIdIn(path) || reportIdIn(path))) return 'site';
  return ACCOUNT_PATHS.some((page) => isAtOrBelow(path, page)) ? 'account' : 'lists';
}

function topItems(path: string, area: AppNav['area'], input: AppNavInput): AppNavItem[] {
  const { siteCount, scanCount } = input;
  // Until the number is known, the order is the one of most people.
  const noSite = siteCount === 0;
  const sites: AppNavItem = {
    id: 'sites',
    href: SITES_PATH,
    label: 'Sites',
    current: path === SITES_PATH,
    count: siteCount,
  };
  const scans: AppNavItem = {
    id: 'scans',
    href: SCANS_PATH,
    label: 'Page scans',
    current: path === SCANS_PATH || (area === 'lists' && !!reportIdIn(path)),
    count: scanCount,
  };
  return noSite ? [scans, sites] : [sites, scans];
}

function siteGroups(siteId: string, input: AppNavInput): AppNavGroup[] {
  const hidden = input.hiddenParts ?? NONE;
  const open = openSitePart(input.location, hidden);
  return PART_GROUPS.map(({ title, parts }) => ({
    title,
    items: parts
      .filter((part) => !hidden.has(part))
      .map((part) => ({
        id: part,
        href: sitePath(siteId, part),
        label: sitePartLabel(part),
        current: part === open,
      })),
  })).filter(({ items }) => items.length > 0);
}

type Entry = Pick<AppNavItem, 'id' | 'href' | 'label'>;

/** Without the pages that this copy does not have. */
function shown(items: readonly Entry[]): Entry[] {
  return items.filter(({ href }) => !isHiddenPage(href));
}

const onlyIf = (condition: boolean, entry: Entry): Entry[] => (condition ? [entry] : []);

function listItems(path: string, account: AccountView | null): AppNavItem[] {
  return shown([
    { id: 'schedules', href: SCHEDULES_PATH, label: 'Schedules' },
    ...onlyIf(showTeamLink(account), { id: 'clients', href: CLIENTS_PATH, label: 'Clients' }),
  ]).map((item) => ({ ...item, current: isAtOrBelow(path, item.href) }));
}

function accountItems(path: string, input: AppNavInput): AppNavItem[] {
  const { account, hasCmsAccess, isAdmin } = input;
  const items = shown([
    { id: 'profile', href: PROFILE_PATH, label: 'Profile' },
    ...onlyIf(showBillingLink(account), {
      id: 'billing',
      href: '/profile/billing',
      label: 'Billing',
    }),
    ...onlyIf(showTeamLink(account), { id: 'team', href: '/settings/team', label: 'Team' }),
    { id: 'branding', href: '/profile/branding', label: 'Branding' },
    { id: 'api-keys', href: '/api-keys', label: 'API keys' },
    { id: 'connected-apps', href: '/connected-apps', label: 'Connected apps' },
    ...onlyIf(hasCmsAccess, {
      id: 'staff',
      href: '/admin',
      label: isAdmin ? 'Admin' : 'Content',
    }),
  ]);
  // Account and Password have no entry of their own: they belong to Profile.
  const open =
    items.find(({ href }) => href !== PROFILE_PATH && isAtOrBelow(path, href))?.href ??
    (isAtOrBelow(path, PROFILE_PATH) ? PROFILE_PATH : undefined);
  return items.map((item) => ({ ...item, current: item.href === open }));
}

export function appNav(input: AppNavInput): AppNav {
  const path = normal(input.location);
  const { siteId, account } = input;
  const area = areaOf(path, siteId);
  const top = topItems(path, area, input);
  if (area === 'site' && siteId) return { top, middle: siteGroups(siteId, input), area };
  if (area === 'account') {
    return { top, middle: [{ title: 'Account', items: accountItems(path, input) }], area };
  }
  return { top, middle: [{ items: listItems(path, account) }], area };
}

export interface BreadcrumbItem {
  label: string;
  /** Missing on the last item: the open page. */
  href?: string;
}

interface AppBreadcrumbInput {
  location: string;
  siteId?: string;
  siteName?: string;
  /** The page of the open report. Missing until the report is loaded. */
  reportUrl?: string;
  hiddenParts?: ReadonlySet<SitePart>;
}

function reportTitle(url: string | undefined, inSite: boolean): string {
  if (!url) return 'Page report';
  const { path, domain } = reportRowLabel(url);
  return inSite ? (path ?? 'Homepage') : `${domain}${path ?? ''}`;
}

/** The way to the open page. Empty on a list and on an account page: the menu shows it. */
export function appBreadcrumb(input: AppBreadcrumbInput): BreadcrumbItem[] {
  const { location, siteId, siteName = 'Site', reportUrl, hiddenParts = NONE } = input;
  const isReport = !!reportIdIn(location);
  const report: BreadcrumbItem = { label: reportTitle(reportUrl, !!siteId) };
  if (isReport && !siteId) return [{ label: 'Page scans', href: SCANS_PATH }, report];

  const part = openSitePart(location, hiddenParts);
  if (!siteId || !part) return [];
  const toSite: BreadcrumbItem[] = [
    { label: 'Sites', href: SITES_PATH },
    { label: siteName, href: sitePath(siteId) },
  ];
  if (isReport) {
    const pages = { label: sitePartLabel('pages'), href: sitePath(siteId, 'pages') };
    return [...toSite, ...(hiddenParts.has('pages') ? [] : [pages]), report];
  }
  if (normal(location).endsWith('/analyze')) return [...toSite, { label: 'Site scan' }];
  if (part === 'overview') return [toSite[0], { label: siteName }];
  return [...toSite, { label: sitePartLabel(part) }];
}
