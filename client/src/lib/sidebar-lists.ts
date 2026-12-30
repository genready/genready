import { reportIdIn, SCANS_PATH, siteIdIn, SITES_PATH } from '@/lib/app-paths';

/** The two lists of the sidebar that open and close. */
export type SidebarListId = 'sites' | 'scans';
/** What the person opened or closed. A list without an entry follows the open page. */
export type SidebarChoices = Partial<Record<SidebarListId, boolean>>;

export const SIDEBAR_LIST_MAX = 10;
const STORAGE_KEY = 'genready_sidebar_lists';

/** The first 10. The open item takes the last place when it is not one of them. */
export function withOpenItem<T extends { id: string }>(items: readonly T[], open?: T): T[] {
  const first = items.slice(0, SIDEBAR_LIST_MAX);
  if (!open || first.some(({ id }) => id === open.id)) return first;
  return [...first.slice(0, SIDEBAR_LIST_MAX - 1), open];
}

/** Until the person chooses, the list that the open page belongs to is open. */
export function isListOpen(id: SidebarListId, location: string, choices: SidebarChoices): boolean {
  const path = location.toLowerCase().replace(/\/+$/, '');
  const here =
    id === 'sites'
      ? path === SITES_PATH || !!siteIdIn(path)
      : path === SCANS_PATH || !!reportIdIn(path);
  return choices[id] ?? here;
}

export function readChoices(): SidebarChoices {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}');
    if (typeof saved !== 'object' || saved === null) return {};
    const { sites, scans } = saved as Record<string, unknown>;
    return {
      ...(typeof sites === 'boolean' && { sites }),
      ...(typeof scans === 'boolean' && { scans }),
    };
  } catch {
    // The storage is blocked, or its text is broken.
    return {};
  }
}

export function saveChoices(choices: SidebarChoices): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(choices));
  } catch {
    // Blocked or full: the choice counts until the page loads again.
  }
}
