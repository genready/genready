import { ORIGINS } from '@shared/accountOrigins';
import { SOURCE_KINDS } from '@shared/trafficSources';
import { analyticsPath, type AnalyticsTabId } from './admin-nav';
import { DEFAULT, type Period } from './analytics-period';

/**
 * Where accounts and visitors come from, as the address of the page has it:
 * `origin` for where an account started, `source` for the site before ours. A
 * visitor has no account yet, so these are two lists.
 */
export interface SourceFilter {
  key: 'origin' | 'source';
  options: readonly { id: string; label: string }[];
  /** What the numbers have with a choice. */
  text: (id: string) => string;
}

/** A scan without an account comes from one of these two. */
const WITHOUT_ACCOUNT: Record<string, string> = {
  web: ' Scans on the website without an account count too.',
  wordpress: ' Scans of the plugin without an account count too.',
};

const FILTERS: readonly SourceFilter[] = [
  {
    key: 'origin',
    options: ORIGINS,
    text: (id) =>
      `Only accounts that started there, and all their scans.${WITHOUT_ACCOUNT[id] ?? ''} Deleted accounts are not here.`,
  },
  {
    key: 'source',
    options: SOURCE_KINDS,
    text: () => 'Only visitors and sign-ups with this source.',
  },
];

/** The filter of a tab. The errors have none. */
export function sourceFilter(tab: AnalyticsTabId): SourceFilter | null {
  if (tab === 'errors') return null;
  return FILTERS.find(({ key }) => key === (tab === 'visitors' ? 'source' : 'origin')) ?? null;
}

/** The choice in the address of the page, or '' for all. A wrong one is all. */
export function sourceFrom(search: string, { key, options }: SourceFilter): string {
  const value = new URLSearchParams(search).get(key);
  return options.find(({ id }) => id === value)?.id ?? '';
}

/** The address of the page with another choice. */
export function withSource(search: string, { key }: SourceFilter, value: string): string {
  const query = new URLSearchParams(search);
  query.set(key, value);
  return query.toString();
}

const join = (parts: string[]) => parts.filter(Boolean).join('&');
const part = (search: string, filter: SourceFilter) => {
  const value = sourceFrom(search, filter);
  return value && `${filter.key}=${value}`;
};

/** What the server gets for the numbers of a tab: the period, and the source with a choice. */
export function numbersOf(tab: AnalyticsTabId, period: Period, search: string): Period {
  const filter = sourceFilter(tab);
  return join([period, filter ? part(search, filter) : '']);
}

/** The address of a tab. It has all choices, so they stay from tab to tab and in a link. */
export function tabAddress(tab: AnalyticsTabId, period: Period, search: string): string {
  const query = join([
    period === DEFAULT ? '' : period,
    ...FILTERS.map((filter) => part(search, filter)),
  ]);
  return query ? `${analyticsPath(tab)}?${query}` : analyticsPath(tab);
}
