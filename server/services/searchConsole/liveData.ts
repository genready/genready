/**
 * The live 28-day Search Console view of one domain, for every user.
 *
 * Two Google answers: AI-answer totals (scope generativeAi, no dimensions)
 * and the pages with traffic (scope overall, dimension page). Both are cached
 * in-process for 12 hours. The join with GenReady's findings is not cached,
 * so a fixed finding shows at once. A Google error is remembered for 5
 * minutes, so reloads do not hammer a failing API. Revoked results and
 * GenReady-side errors are never cached. getSummary does not throw for anything Google or the database can
 * do. The one exception is DomainNotFoundError, which the route maps to 404.
 */
import { and, eq, isNull } from 'drizzle-orm';
import { db } from '../../db';
import { domains } from '@shared/schemas/domains';
import { findings } from '@shared/schemas/findings';
import {
  searchConsoleConnections,
  searchConsoleDomainLinks,
  searchConsoleProperties,
} from '@shared/schemas/searchConsole';
import { normalizeUrl } from '../spiderUrlUtils';
import { ownerKeyForDomain } from '../findings/store';
import { ttlCache } from './cache';
import { withAccessToken } from './connections';
import {
  GSC_CAPABILITIES,
  GoogleApiError,
  GrantRevokedError,
  queryAnalytics,
} from './googleClient';
import { chooseLinks, hostPageFilter } from './matching';
import type { SearchConsolePage, SearchConsoleSummary } from '@shared/searchConsoleTypes';

export type { SearchConsolePage, SearchConsoleSummary };

export class DomainNotFoundError extends Error {
  constructor() {
    super('Domain not found');
    this.name = 'DomainNotFoundError';
  }
}

interface AnalyticsRow {
  keys: string[];
  clicks: number;
  impressions: number;
}

const CACHE_TTL_MS = 12 * 60 * 60 * 1000;
const CACHE_MAX_ENTRIES = 500;
const PAGES_ROW_LIMIT = 1000;
const MAX_PAGES = 20;
const FINAL_DATA_LAG_DAYS = 3;
const RANGE_DAYS = 28;
const DAY_MS = 24 * 60 * 60 * 1000;

const answers = ttlCache<AnalyticsRow[]>(CACHE_MAX_ENTRIES, CACHE_TTL_MS);
/** Google failed for this view a moment ago: answer `error` without asking again. */
const ERROR_TTL_MS = 5 * 60 * 1000;
const recentErrors = ttlCache<true>(CACHE_MAX_ENTRIES, ERROR_TTL_MS);

export function clearSummaryCache(): void {
  answers.clear();
  recentErrors.clear();
}

function isoDay(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

/** The 28 days (inclusive) that end 3 days before today in UTC: final data only. */
export function summaryRange(now: Date = new Date()): { start: string; end: string } {
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const end = today - FINAL_DATA_LAG_DAYS * DAY_MS;
  return { start: isoDay(end - (RANGE_DAYS - 1) * DAY_MS), end: isoDay(end) };
}

/** Error class and Google status only. A message could echo request data. */
export function errorLabel(err: unknown): string {
  return err instanceof GoogleApiError ? `GoogleApiError ${err.status}` : (err as Error)?.name;
}

/**
 * One key for a page, so a Google URL and a finding's primary URL compare
 * equal. normalizeUrl (the spider helper) drops the hash, tracking params and
 * a trailing slash and lowercases the host. Scheme and a leading www are also
 * folded: a Domain property reports one canonical form, a scan may store
 * another.
 */
function pageKey(url: string): string {
  const normalized = normalizeUrl(url, url) ?? url.trim();
  return normalized.replace(/^https?:\/\/(www\.)?/i, '');
}

export interface Target {
  propertyId: string;
  siteUrl: string;
  filtered: boolean;
  connectionId: string;
  connectionStatus: string;
  hostname: string;
  /** When the first full history load ran (the sync job), null before it. */
  historyLoadedAt: Date | null;
  /** When the sync job last stored days for the link, null before the first sync. */
  lastSyncedAt: Date | null;
}

export async function loadTarget(
  userId: string,
  domainId: string,
): Promise<Target | 'no_property'> {
  const [domain] = await db
    .select({ id: domains.id, hostname: domains.hostname })
    .from(domains)
    .where(and(eq(domains.id, domainId), eq(domains.userId, userId), isNull(domains.archivedAt)))
    .limit(1);
  if (!domain) throw new DomainNotFoundError();

  const [link] = await db
    .select({
      propertyId: searchConsoleProperties.id,
      siteUrl: searchConsoleProperties.siteUrl,
      filtered: searchConsoleDomainLinks.filtered,
      historyLoadedAt: searchConsoleDomainLinks.historyLoadedAt,
      lastSyncedAt: searchConsoleDomainLinks.lastSyncedAt,
      connectionId: searchConsoleConnections.id,
      connectionStatus: searchConsoleConnections.status,
    })
    .from(searchConsoleDomainLinks)
    .innerJoin(
      searchConsoleProperties,
      eq(searchConsoleProperties.id, searchConsoleDomainLinks.propertyId),
    )
    .innerJoin(
      searchConsoleConnections,
      eq(searchConsoleConnections.id, searchConsoleProperties.connectionId),
    )
    .where(eq(searchConsoleDomainLinks.domainId, domain.id))
    .limit(1);
  if (!link) return 'no_property';
  return { ...link, hostname: domain.hostname };
}

/** Google's answers for the range, from the cache or one token and up to two queries. */
async function loadAnswers(
  target: Target,
  range: { start: string; end: string },
): Promise<{ ai: AnalyticsRow[]; pages: AnalyticsRow[]; aiScopeWholeProperty: boolean }> {
  const host = target.filtered ? target.hostname : null;
  const pageRegex = host ? hostPageFilter(host) : undefined;
  // Read at call time: the probe result decides, and tests flip it.
  const aiFiltered = Boolean(pageRegex) && GSC_CAPABILITIES.pageFilterWithAi;
  const aiScopeWholeProperty = Boolean(pageRegex) && !aiFiltered;

  const aiKey = [target.propertyId, aiFiltered ? host : '*', range.end, 'ai'].join('|');
  const pagesKey = [target.propertyId, host ?? '*', range.end, 'pages'].join('|');

  let ai = answers.get(aiKey);
  let pages = answers.get(pagesKey);

  if (!ai || !pages) {
    await withAccessToken(target.connectionId, async (token) => {
      if (!ai) {
        ai = await queryAnalytics(token, target.siteUrl, {
          startDate: range.start,
          endDate: range.end,
          scope: 'generativeAi',
          ...(aiFiltered ? { pageRegex } : {}),
        });
        answers.set(aiKey, ai);
      }
      if (!pages) {
        pages = await queryAnalytics(token, target.siteUrl, {
          startDate: range.start,
          endDate: range.end,
          scope: 'overall',
          dimensions: ['page'],
          rowLimit: PAGES_ROW_LIMIT,
          ...(pageRegex ? { pageRegex } : {}),
        });
        answers.set(pagesKey, pages);
      }
    });
  }
  return { ai: ai ?? [], pages: pages ?? [], aiScopeWholeProperty };
}

interface PageFindings {
  open: number;
  reportId?: string;
  reportSeenAt: number;
}

/** Findings of the domain, by page: open count and the report of the latest finding that has one. */
async function loadFindings(
  userId: string,
  domainId: string,
): Promise<{ any: boolean; byPage: Map<string, PageFindings> }> {
  const rows = await db
    .select({
      primaryUrl: findings.primaryUrl,
      status: findings.status,
      lastSeenAt: findings.lastSeenAt,
      lastSeenReportId: findings.lastSeenReportId,
    })
    .from(findings)
    .where(and(eq(findings.userId, userId), eq(findings.ownerKey, ownerKeyForDomain(domainId))));

  const byPage = new Map<string, PageFindings>();
  for (const row of rows) {
    if (!row.primaryUrl) continue;
    const key = pageKey(row.primaryUrl);
    const entry = byPage.get(key) ?? { open: 0, reportSeenAt: -1 };
    if (row.status === 'open' || row.status === 'regressed') entry.open += 1;
    const seenAt = row.lastSeenAt ? new Date(row.lastSeenAt).getTime() : 0;
    if (row.lastSeenReportId && seenAt > entry.reportSeenAt) {
      entry.reportId = row.lastSeenReportId;
      entry.reportSeenAt = seenAt;
    }
    byPage.set(key, entry);
  }
  return { any: rows.length > 0, byPage };
}

function joinPages(
  rows: AnalyticsRow[],
  known: { any: boolean; byPage: Map<string, PageFindings> },
): SearchConsolePage[] {
  const merged = new Map<string, SearchConsolePage>();
  for (const row of rows) {
    const url = row.keys[0];
    if (!url) continue;
    const key = pageKey(url);
    const existing = merged.get(key);
    if (existing) {
      // Two Google URLs that normalize to one page (for example with and without a tracking parameter).
      existing.clicks += row.clicks;
      existing.impressions += row.impressions;
      continue;
    }
    const found = known.byPage.get(key);
    merged.set(key, {
      url,
      clicks: row.clicks,
      impressions: row.impressions,
      openIssues: found?.open ?? 0,
      ...(found?.reportId ? { reportId: found.reportId } : {}),
    });
  }
  const list = [...merged.values()];
  const shown = known.any ? list.filter((p) => p.openIssues > 0) : list;
  return shown
    .sort((a, b) => b.clicks - a.clicks || b.impressions - a.impressions)
    .slice(0, MAX_PAGES);
}

/**
 * A domain without a link: the siteUrl of a property that a revoked
 * connection of the user stored and that would match the domain, else null.
 * A refresh drops the links of a revoked connection (only active ones count),
 * so this tells "Reconnect" apart from "no property matches". It reads the
 * stored properties only, never Google. A failure answers null.
 */
export async function revokedMatch(userId: string, domainId: string): Promise<string | null> {
  try {
    const [domain] = await db
      .select({ id: domains.id, hostname: domains.hostname })
      .from(domains)
      .where(and(eq(domains.id, domainId), eq(domains.userId, userId), isNull(domains.archivedAt)))
      .limit(1);
    if (!domain) return null;
    const props = await db
      .select({
        id: searchConsoleProperties.id,
        siteUrl: searchConsoleProperties.siteUrl,
        permissionLevel: searchConsoleProperties.permissionLevel,
      })
      .from(searchConsoleProperties)
      .innerJoin(
        searchConsoleConnections,
        eq(searchConsoleProperties.connectionId, searchConsoleConnections.id),
      )
      .where(
        and(
          eq(searchConsoleProperties.userId, userId),
          eq(searchConsoleConnections.userId, userId),
          eq(searchConsoleConnections.status, 'revoked'),
        ),
      );
    const [link] = chooseLinks([domain], props);
    return link ? (props.find((p) => p.id === link.propertyId)?.siteUrl ?? null) : null;
  } catch (err) {
    console.warn(`[search-console] revoked property lookup failed: ${errorLabel(err)}`);
    return null;
  }
}

export async function getSummary(
  userId: string,
  domainId: string,
  now: Date = new Date(),
): Promise<SearchConsoleSummary> {
  const range = summaryRange(now);
  try {
    const target = await loadTarget(userId, domainId);
    if (target === 'no_property') {
      const property = await revokedMatch(userId, domainId);
      return property ? { status: 'revoked', property, range } : { status: 'no_property', range };
    }

    const base = { property: target.siteUrl, filtered: target.filtered, range };
    if (target.connectionStatus === 'revoked') return { status: 'revoked', ...base };

    const errorKey = [target.propertyId, target.filtered ? target.hostname : '*', range.end].join(
      '|',
    );
    if (recentErrors.get(errorKey)) return { status: 'error', range };
    try {
      const google = await loadAnswers(target, range);
      const known = await loadFindings(userId, domainId);
      return {
        status: 'ok',
        ...base,
        ...(google.aiScopeWholeProperty ? { aiScopeWholeProperty: true } : {}),
        ai: {
          clicks: google.ai.reduce((sum, r) => sum + r.clicks, 0),
          impressions: google.ai.reduce((sum, r) => sum + r.impressions, 0),
        },
        pages: joinPages(google.pages, known),
        // Pages may be empty only because none with traffic has open issues.
        ...(google.pages.some((r) => r.clicks > 0 || r.impressions > 0)
          ? { hasWebTraffic: true }
          : {}),
        ...(known.any ? {} : { noFindings: true }),
      };
    } catch (err) {
      if (err instanceof GrantRevokedError) return { status: 'revoked', ...base };
      if (err instanceof GoogleApiError) recentErrors.set(errorKey, true);
      throw err;
    }
  } catch (err) {
    if (err instanceof DomainNotFoundError) throw err;
    console.warn(`[search-console] summary failed: ${errorLabel(err)}`);
    return { status: 'error', range };
  }
}

/**
 * The Search Console impressions of one page between two days (YYYY-MM-DD,
 * inclusive), read live. For the Prove job of an own-site brief. Null without a
 * property, with a revoked connection, and on any error: a background job
 * calls it, so it never throws. It logs nothing, so no URL reaches a log.
 */
export async function readPageImpressions(
  userId: string,
  domainId: string,
  url: string,
  start: string,
  end: string,
): Promise<number | null> {
  try {
    const target = await loadTarget(userId, domainId);
    if (target === 'no_property' || target.connectionStatus === 'revoked') return null;
    const rows = await withAccessToken(target.connectionId, (token) =>
      queryAnalytics(token, target.siteUrl, {
        startDate: start,
        endDate: end,
        scope: 'overall',
        pageEquals: url,
      }),
    );
    return rows.reduce((sum, row) => sum + row.impressions, 0);
  } catch {
    return null;
  }
}
