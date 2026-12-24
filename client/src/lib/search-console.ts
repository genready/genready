/**
 * Copy and small pure helpers for the Search Console UI
 * (client/src/components/search-console/). No React here, so each rule is
 * tested on its own.
 */
import { RULES } from '@shared/findings/rules';
import type { FixImpact, SearchConsoleSummary } from '@shared/searchConsoleTypes';

export const CONNECT_URL = '/api/search-console/connect';
export const HELP_URL = '/help/connect-google-search-console';

export const COPY = {
  notConfigured: 'Google Search Console is not configured.',
  connect: 'Connect Google Search Console',
  noProperty: 'No Search Console property matches this domain.',
  loadError: 'Could not load Google data. Try again later.',
  noData: 'No data yet.',
  connectFailed: 'Could not connect Google Search Console.',
  connectScope: 'Google did not give access to Search Console data.',
  connectScopeHelp: 'Tick the box on the Google screen and try again.',
  /** Google shows a checkbox for the Search Console scope, because we also ask for openid + email. */
  consentHint: 'On the Google screen, tick the box for Search Console data.',
  /** A team member reads the data but cannot connect: the server answers 403 OWNER_ONLY. */
  ownerOnly: 'Only the account owner can connect Google Search Console.',
  tryAgain: 'Try again',
  notAvailable: 'Numbers are not available for this fix.',
} as const;

/** The connect route is a browser redirect to Google, not a JSON call. */
export function startGoogleConnect(): void {
  window.location.assign(CONNECT_URL);
}

const numberFormat = new Intl.NumberFormat('en-US');

export function formatCount(n: number): string {
  return numberFormat.format(n);
}

export function plural(n: number, one: string, many: string): string {
  return `${formatCount(n)} ${n === 1 ? one : many}`;
}

const CALLBACK_PARAMS = ['gsc', 'linked', 'verified', 'reason'] as const;

export interface CallbackToast {
  title: string;
  description?: string;
  variant?: 'destructive';
  /** Offer a "Try again" action that starts the connect again. */
  retry?: true;
}

/** The toast for the `?gsc=` the OAuth callback adds to the domains page. */
export function callbackToast(params: URLSearchParams): CallbackToast | null {
  const gsc = params.get('gsc');
  if (gsc === 'connected') {
    const linked = Number(params.get('linked')) || 0;
    const verified = Number(params.get('verified')) || 0;
    return { title: `Connected. ${plural(linked, 'site', 'sites')} linked, ${verified} verified.` };
  }
  if (gsc === 'error') {
    if (params.get('reason') === 'scope') {
      return {
        title: COPY.connectScope,
        description: COPY.connectScopeHelp,
        variant: 'destructive',
        retry: true,
      };
    }
    return { title: COPY.connectFailed, variant: 'destructive' };
  }
  return null;
}

/** The query string without the callback parameters, '' when nothing is left. */
export function stripCallbackParams(
  search: string,
  keys: readonly string[] = CALLBACK_PARAMS,
): string {
  const params = new URLSearchParams(search);
  for (const key of keys) params.delete(key);
  const rest = params.toString();
  return rest ? `?${rest}` : '';
}

const DOMAIN_PREFIX = 'sc-domain:';

/**
 * The hostname a domain would need to match this property, in GenReady's
 * form (lowercase, no `www.`). Null for a property with a path: no domain
 * matches it. Mirrors normalizePropertyHost in server/services/searchConsole/matching.ts.
 */
export function propertyHost(siteUrl: string): string | null {
  if (siteUrl.startsWith(DOMAIN_PREFIX)) {
    const host = siteUrl.slice(DOMAIN_PREFIX.length).trim().toLowerCase();
    return host || null;
  }
  let url: URL;
  try {
    url = new URL(siteUrl);
  } catch {
    return null;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  if (url.pathname !== '/' || url.search || url.hash || url.port) return null;
  return url.hostname.toLowerCase().replace(/^www\./, '') || null;
}

/** The notes that name the property when the numbers are not simply this site's. */
export function propertyNote(
  summary: Pick<SearchConsoleSummary, 'property' | 'filtered' | 'aiScopeWholeProperty'>,
  hostname: string,
): string[] {
  const notes: string[] = [];
  if (!summary.property) return notes;
  if (summary.filtered) notes.push(`Data from ${summary.property}, filtered to ${hostname}`);
  if (summary.aiScopeWholeProperty) {
    notes.push(`AI numbers cover the whole property ${summary.property}.`);
  }
  return notes;
}

export function fixReasonText(reason: FixImpact['reason']): string | null {
  switch (reason) {
    case 'before_ai_data':
      return 'AI data starts on 18 May 2026.';
    case 'outside_window':
      return 'Page numbers are not available for fixes older than 16 months.';
    case 'ai_page_unsupported':
      return 'Google does not give AI numbers for a single page.';
    case 'history_incomplete':
      return 'GenReady has not stored Google data for the whole window yet.';
    default:
      return null;
  }
}

/** Null once the full 28 days after the fix have final data. */
export function daysAfterText(daysAfter: number): string | null {
  if (daysAfter >= 28) return null;
  if (daysAfter <= 0) return 'Google has no final data after the fix yet.';
  return `${plural(daysAfter, 'day', 'days')} after the fix so far.`;
}

export function formatRuleName(ruleId: string): string {
  return RULES[ruleId]?.metric ?? ruleId;
}

/** `2026-11-05` as `5 Nov 2026`, read as a UTC day. */
export function formatDay(isoDay: string, withYear = true): string {
  return new Date(`${isoDay}T00:00:00Z`).toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    ...(withYear ? { year: 'numeric' } : {}),
    timeZone: 'UTC',
  });
}

/** `2026-11-05` as `Nov 26`, for the ticks of a range longer than a year. */
export function formatMonth(isoDay: string): string {
  return new Date(`${isoDay}T00:00:00Z`).toLocaleDateString('en-GB', {
    month: 'short',
    year: '2-digit',
    timeZone: 'UTC',
  });
}

/** The path of a page URL for a compact table cell, the URL itself if it does not parse. */
export function pagePath(url: string): string {
  try {
    const u = new URL(url);
    return `${u.pathname}${u.search}` || '/';
  } catch {
    return url;
  }
}
