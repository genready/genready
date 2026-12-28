import type { Domain } from './api-domains';
import { sitePath } from './app-paths';

export const SIDEBAR_DOMAIN_LIMIT = 3;

export interface SidebarDomainItem {
  id: string;
  label: string;
  sublabel: string | null;
  href: string;
  score: number | null;
  isCurrent: boolean;
}

export interface SidebarDomains {
  items: SidebarDomainItem[];
  total: number;
  hasMore: boolean;
}

function stripWww(hostname: string): string {
  return hostname.toLowerCase().replace(/^www\./, '');
}

export function hostnameOf(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    return stripWww(new URL(url).hostname);
  } catch {
    return null;
  }
}

function toTime(iso: string | null | undefined): number {
  const t = iso ? Date.parse(iso) : NaN;
  return Number.isNaN(t) ? -Infinity : t;
}

function toItem(d: Domain, currentHostname: string | null): SidebarDomainItem {
  const hostname = stripWww(d.hostname);
  const displayName = d.displayName?.trim() || null;
  const showHostname = displayName !== null && stripWww(displayName) !== hostname;
  return {
    id: d.id,
    label: displayName ?? hostname,
    sublabel: showHostname ? hostname : null,
    href: sitePath(d.id),
    score: d.latestScore ?? null,
    isCurrent: currentHostname !== null && hostname === currentHostname,
  };
}

// The domain of the report being viewed comes first, then the most recently
// analyzed; domains that were never analyzed fall back to newest-added.
export function buildSidebarDomains(
  domains: readonly Domain[],
  {
    currentHostname = null,
    limit = SIDEBAR_DOMAIN_LIMIT,
  }: { currentHostname?: string | null; limit?: number } = {},
): SidebarDomains {
  const current = currentHostname ? stripWww(currentHostname) : null;
  const sorted = [...domains].sort((a, b) => {
    const aCurrent = current !== null && stripWww(a.hostname) === current;
    const bCurrent = current !== null && stripWww(b.hostname) === current;
    if (aCurrent !== bCurrent) return aCurrent ? -1 : 1;
    const byAnalysis = toTime(b.lastAnalyzedAt) - toTime(a.lastAnalyzedAt);
    if (byAnalysis !== 0 && !Number.isNaN(byAnalysis)) return byAnalysis;
    return toTime(b.createdAt) - toTime(a.createdAt) || a.hostname.localeCompare(b.hostname);
  });
  return {
    items: sorted.slice(0, limit).map((d) => toItem(d, current)),
    total: domains.length,
    hasMore: domains.length > limit,
  };
}
