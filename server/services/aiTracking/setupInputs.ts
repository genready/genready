/**
 * What the prompt setup reads about a site: its own pages and, only with the
 * consent of the user, its top Search Console queries. The query list goes to
 * the caller only: never to the database, a log line or an error message.
 */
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

const MAX_PAGES = 10;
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

/** The most important pages of the latest complete site analysis. */
async function readSitePages(domainId: string): Promise<Page[]> {
  const { rows } = await pool.query<Page>(
    `SELECT p.url, left(r.markdown_content, $2) AS excerpt
     FROM site_analysis_pages p JOIN analysis_reports r ON r.id = p.analysis_report_id
     WHERE p.site_analysis_id = (
         SELECT id FROM site_analyses WHERE domain_id = $1 AND status = 'complete'
         ORDER BY completed_at DESC NULLS LAST LIMIT 1)
       AND p.status = 'complete' AND r.markdown_content <> ''
     ORDER BY p.weight DESC, length(p.url), p.url
     LIMIT $3`,
    [domainId, EXCERPT_CHARS, MAX_PAGES],
  );
  return rows;
}

/** A URL on this host, with or without www. A subdomain does not match. */
function hostUrlPattern(hostname: string): string {
  const escaped = hostname.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return `^https?://(www\\.)?${escaped}(:[0-9]+)?([/?#]|$)`;
}

/** The latest complete page report of the user on the host. */
async function readLatestReport(userId: string, hostname: string): Promise<Page[]> {
  const { rows } = await pool.query<Page>(
    `SELECT r.url, left(r.markdown_content, $3) AS excerpt
     FROM analysis_reports r
     WHERE r.user_id = $1 AND r.url ~* $2 AND r.status = 'complete' AND r.markdown_content <> ''
     ORDER BY r.created_at DESC
     LIMIT 1`,
    [userId, hostUrlPattern(hostname), EXCERPT_CHARS],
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

/**
 * Throws DomainNotFoundError when the domain is not a live domain of the user.
 * Search Console is read only when the caller asks for it AND the profile holds
 * the consent, and not without page text: then no draft is made. A Google error
 * gives no queries and never fails the setup.
 */
export async function collectSetupInputs(
  userId: string,
  domainId: string,
  opts: { useSearchConsole: boolean },
): Promise<SetupInputs> {
  const { rows } = await pool.query<{
    hostname: string;
    display_name: string | null;
    consent: boolean;
  }>(
    `SELECT d.hostname, d.display_name, p.search_console_consent_at IS NOT NULL AS consent
     FROM domains d LEFT JOIN ai_tracking_profiles p ON p.domain_id = d.id
     WHERE d.id = $1 AND d.user_id = $2 AND d.archived_at IS NULL`,
    [domainId, userId],
  );
  const domain = rows[0];
  if (!domain) throw new DomainNotFoundError();
  const sitePages = await readSitePages(domainId);
  const pages = sitePages.length > 0 ? sitePages : await readLatestReport(userId, domain.hostname);
  const searchConsole =
    opts.useSearchConsole && domain.consent && pages.length > 0
      ? await readSearchConsole(userId, domainId)
      : { queries: [], topCountry: null };
  return { hostname: domain.hostname, displayName: domain.display_name, pages, ...searchConsole };
}
