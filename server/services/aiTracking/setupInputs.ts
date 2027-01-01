/**
 * What the prompt setup reads about a site: its own pages and, only with the
 * consent of the user, its top Search Console queries. The query list goes to
 * the caller only: never to the database, a log line or an error message.
 */
import { MAX_SETUP_PAGES } from '../../../shared/aiTracking';
import type { SetupSource } from '../../../shared/aiVisibilityTypes';
import { alpha3ToAlpha2 } from '../../../shared/countryCodes';
import { pool } from '../../db';
import { withAccessToken } from '../searchConsole/connections';
import { queryAnalytics } from '../searchConsole/googleClient';
import {
  DomainNotFoundError,
  errorLabel,
  loadTarget,
  summaryRange,
} from '../searchConsole/liveData';
import { hostPageFilter } from '../searchConsole/matching';

const EXCERPT_CHARS = 1500;
const MAX_QUERIES = 100;

export interface SetupInputs {
  hostname: string;
  displayName: string | null;
  pages: { url: string; excerpt: string }[];
  queries: string[];
  topCountry: string | null;
}

type Page = SetupInputs['pages'][number];
/** A page with the UTC day of its scan. The day never goes to the LLM. */
type DatedPage = Page & { day: string | null };

/** The pages with text of the latest complete site analysis of the domain $1. */
const SITE_PAGES_SQL = `FROM site_analysis_pages p
     JOIN analysis_reports r ON r.id = p.analysis_report_id
     JOIN site_analyses a ON a.id = p.site_analysis_id
     WHERE p.site_analysis_id = (
         SELECT id FROM site_analyses WHERE domain_id = $1 AND status = 'complete'
         ORDER BY completed_at DESC NULLS LAST LIMIT 1)
       AND p.status = 'complete' AND r.markdown_content <> ''`;
const SITE_PAGES_DAY_SQL = `(a.completed_at AT TIME ZONE 'UTC')::date::text AS day`;
/** The most important page first. */
const SITE_PAGES_ORDER_SQL = 'ORDER BY p.weight DESC, length(p.url), p.url';

/** The most important site pages, or of the chosen ones those that the analysis has. */
async function readSitePages(domainId: string, chosen?: readonly string[]): Promise<DatedPage[]> {
  const { rows } = await pool.query<DatedPage>(
    `SELECT p.url, left(r.markdown_content, $2) AS excerpt, ${SITE_PAGES_DAY_SQL}
     ${SITE_PAGES_SQL}
       AND ($4::text[] IS NULL OR p.url = ANY($4::text[]))
     ${SITE_PAGES_ORDER_SQL}
     LIMIT $3`,
    // A scan can have an address twice. Without a limit, that takes no place of a chosen page.
    [domainId, EXCERPT_CHARS, chosen ? null : MAX_SETUP_PAGES, chosen ?? null],
  );
  return rows.filter((row, i) => rows.findIndex(({ url }) => url === row.url) === i);
}

/** All site pages that the user can choose. Without their text: a site can have thousands. */
async function listSitePages(domainId: string): Promise<{ url: string; day: string | null }[]> {
  const { rows } = await pool.query<{ url: string; day: string | null }>(
    `SELECT p.url, ${SITE_PAGES_DAY_SQL} ${SITE_PAGES_SQL} ${SITE_PAGES_ORDER_SQL}`,
    [domainId],
  );
  return rows;
}

/** A URL on this host, with or without www. A subdomain does not match. */
function hostUrlPattern(hostname: string): string {
  const escaped = hostname.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return `^https?://(www\\.)?${escaped}(:[0-9]+)?([/?#]|$)`;
}

/** The latest complete page report of the user on the host. */
async function readLatestReport(userId: string, hostname: string): Promise<DatedPage[]> {
  const { rows } = await pool.query<DatedPage>(
    `SELECT r.url, left(r.markdown_content, $3) AS excerpt,
            (r.created_at AT TIME ZONE 'UTC')::date::text AS day
     FROM analysis_reports r
     WHERE r.user_id = $1 AND r.url ~* $2 AND r.status = 'complete' AND r.markdown_content <> ''
     ORDER BY r.created_at DESC
     LIMIT 1`,
    [userId, hostUrlPattern(hostname), EXCERPT_CHARS],
  );
  return rows;
}

/** One complete page report on the host that belongs to the user or to nobody (a visitor's scan). */
async function readNamedReport(
  userId: string,
  reportId: string,
  hostname: string,
): Promise<DatedPage[]> {
  const { rows } = await pool.query<DatedPage>(
    `SELECT r.url, left(r.markdown_content, $4) AS excerpt,
            (r.created_at AT TIME ZONE 'UTC')::date::text AS day
     FROM analysis_reports r
     WHERE r.id = $1 AND (r.user_id = $2 OR r.user_id IS NULL) AND r.url ~* $3
       AND r.status = 'complete' AND r.markdown_content <> ''`,
    [reportId, userId, hostUrlPattern(hostname), EXCERPT_CHARS],
  );
  return rows;
}

type SearchConsoleInputs = Pick<SetupInputs, 'queries' | 'topCountry'>;

async function readSearchConsole(userId: string, domainId: string): Promise<SearchConsoleInputs> {
  const none = { queries: [], topCountry: null };
  try {
    const target = await loadTarget(userId, domainId);
    if (target === 'no_property' || target.connectionStatus === 'revoked') return none;
    const { start, end } = summaryRange();
    const base = {
      startDate: start,
      endDate: end,
      scope: 'overall' as const,
      // The property also covers other hosts: without the filter their queries come back too.
      ...(target.filtered ? { pageRegex: hostPageFilter(target.hostname) } : {}),
    };
    const [queries, countries] = await withAccessToken(target.connectionId, (token) =>
      Promise.all([
        queryAnalytics(token, target.siteUrl, {
          ...base,
          dimensions: ['query'],
          rowLimit: MAX_QUERIES,
        }),
        queryAnalytics(token, target.siteUrl, { ...base, dimensions: ['country'], rowLimit: 1 }),
      ]),
    );
    return {
      queries: queries.flatMap((row) => row.keys.slice(0, 1)).filter(Boolean),
      topCountry: alpha3ToAlpha2(countries[0]?.keys[0] ?? ''),
    };
  } catch (err) {
    console.warn(`[ai-tracking] setup without Search Console data: ${errorLabel(err)}`);
    return none;
  }
}

interface SetupDomain {
  hostname: string;
  display_name: string | null;
  consent: boolean;
}

/** Throws DomainNotFoundError when the domain is not a live domain of the user. */
async function readDomain(userId: string, domainId: string): Promise<SetupDomain> {
  const { rows } = await pool.query<SetupDomain>(
    `SELECT d.hostname, d.display_name, p.search_console_consent_at IS NOT NULL AS consent
     FROM domains d LEFT JOIN ai_tracking_profiles p ON p.domain_id = d.id
     WHERE d.id = $1 AND d.user_id = $2 AND d.archived_at IS NULL`,
    [domainId, userId],
  );
  if (!rows[0]) throw new DomainNotFoundError();
  return rows[0];
}

interface SetupOptions {
  useSearchConsole: boolean;
  reportId?: string;
  pages?: readonly string[];
}

/** The chosen pages, else the page of the named report, else the usual pages. */
async function readPages(
  userId: string,
  domainId: string,
  hostname: string,
  { reportId, pages }: SetupOptions,
): Promise<DatedPage[]> {
  if (pages) return readSitePages(domainId, pages);
  const named = reportId ? await readNamedReport(userId, reportId, hostname) : [];
  if (named.length > 0) return named;
  const sitePages = await readSitePages(domainId);
  return sitePages.length > 0 ? sitePages : readLatestReport(userId, hostname);
}

/** What collectSetupInputs can read, for the setup screen. Never reads Search Console. */
export async function describeSetupSource(userId: string, domainId: string): Promise<SetupSource> {
  const domain = await readDomain(userId, domainId);
  const sitePages = await listSitePages(domainId);
  if (sitePages.length > 0) {
    const urls = [...new Set(sitePages.map((p) => p.url))];
    return { kind: 'site_analysis', day: sitePages[0].day, pages: urls };
  }
  const report = await readLatestReport(userId, domain.hostname);
  return {
    kind: report.length > 0 ? 'page_report' : 'none',
    day: report[0]?.day ?? null,
    pages: report.map((p) => p.url),
  };
}

/**
 * Throws DomainNotFoundError when the domain is not a live domain of the user.
 * Search Console is read only when the caller asks for it AND the profile holds
 * the consent, and not without page text: then no draft is made. A Google error
 * gives no queries and never fails the setup. With `reportId`, the pages are only
 * the page of that report, or the usual pages when the report is gone. With `pages`,
 * only those of them that the newest site analysis has: none when they are all gone.
 */
export async function collectSetupInputs(
  userId: string,
  domainId: string,
  opts: SetupOptions,
): Promise<SetupInputs> {
  const domain = await readDomain(userId, domainId);
  const dated = await readPages(userId, domainId, domain.hostname, opts);
  const pages = dated.map(({ url, excerpt }) => ({ url, excerpt }));
  const searchConsole =
    opts.useSearchConsole && domain.consent && pages.length > 0
      ? await readSearchConsole(userId, domainId)
      : { queries: [], topCountry: null };
  return { hostname: domain.hostname, displayName: domain.display_name, pages, ...searchConsole };
}
