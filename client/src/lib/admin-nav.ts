import { ownText } from '@shared/planSentences';
import { inCloud } from '@/lib/self-host';

/**
 * The sections of the admin panel and the tabs of its analytics. Each one has
 * an address: /admin/:section and /admin/analytics/:tab.
 */
export const ADMIN_PATH = '/admin';

export type AdminSectionId =
  'ai-settings' | 'ai-prompts' | 'articles' | 'users' | 'analytics' | 'resets';
export type AnalyticsTabId =
  'accounts' | 'visitors' | 'activation' | 'features' | 'plans' | 'errors';

interface Entry<Id> {
  id: Id;
  label: string;
}

/** What the address opens. `tab` is there only for the analytics. */
export interface AdminPlace {
  section: AdminSectionId;
  tab?: AnalyticsTabId;
}

/** An editor writes articles and sees nothing else. */
export function adminSections(isAdmin: boolean): Entry<AdminSectionId>[] {
  const articles: Entry<AdminSectionId> = { id: 'articles', label: 'Articles' };
  if (!isAdmin) return [articles];
  return [
    { id: 'ai-settings', label: 'AI settings' },
    { id: 'ai-prompts', label: 'AI prompts' },
    articles,
    { id: 'users', label: ownText('Users and credits', 'Users') },
    { id: 'analytics', label: 'Analytics' },
    { id: 'resets', label: 'Resets' },
  ];
}

/** The first tab opens at the address of the section. A self-hosted copy sells no plans. */
export function analyticsTabs(): Entry<AnalyticsTabId>[] {
  return [
    { id: 'accounts', label: 'Accounts and scans' },
    { id: 'visitors', label: 'Visitors' },
    { id: 'activation', label: 'Activation and return' },
    { id: 'features', label: 'Features' },
    ...inCloud<Entry<AnalyticsTabId>>({ id: 'plans', label: 'Plans and churn' }),
    { id: 'errors', label: 'Errors' },
  ];
}

export const adminPath = (section: AdminSectionId): string => `${ADMIN_PATH}/${section}`;

export function analyticsPath(tab: AnalyticsTabId): string {
  const analytics = adminPath('analytics');
  return tab === analyticsTabs()[0].id ? analytics : `${analytics}/${tab}`;
}

/** The place that an address opens, or null when this person has no such page. */
export function adminPlace(pathname: string, isAdmin: boolean): AdminPlace | null {
  const [, asked, askedTab, ...rest] = pathname.toLowerCase().split('/').filter(Boolean);
  if (rest.length > 0) return null;
  const sections = adminSections(isAdmin);
  const section = asked === undefined ? sections[0] : sections.find(({ id }) => id === asked);
  if (!section) return null;
  if (section.id !== 'analytics') return askedTab ? null : { section: section.id };
  const tabs = analyticsTabs();
  const tab = askedTab === undefined ? tabs[0] : tabs.find(({ id }) => id === askedTab);
  return tab ? { section: 'analytics', tab: tab.id } : null;
}
