import { and, asc, eq, inArray, isNotNull, isNull, ne, or, sql, type SQL } from 'drizzle-orm';
import { clients, clientSites } from '@shared/schemas/agency';
import { aiTrackingProfiles, aiTrackingWeekly } from '@shared/schemas/aiTracking';
import { domains, type Domain } from '@shared/schemas/domains';
import type { BriefView, GapList } from '@shared/aiGapTypes';
import type { AiVisibilityOverview, OverviewRange } from '@shared/aiVisibilityTypes';
import { db } from '../db';
import { getBrief, getGapList } from '../services/aiGaps/briefs';
import { getOverview } from '../services/aiTracking/views';
import { extractOverallScore, listLatestSiteRunsForUser } from '../services/domainService';
import { resolveBranding } from '../utils/pdfBranding';
import { readClientName, type Account } from './account';

/**
 * The reads of the client portal. Each function below reads results that are
 * already stored. What the tests prove:
 * - server/tests/eeImports.test.ts: no file under server/ee imports a vendor,
 *   snapshot, setup, queue or Listen module directly, and the briefs module
 *   gives getGapList and getBrief only. It does not follow the imports of the
 *   modules that it allows.
 * - server/tests/agencyCloro.db.test.ts: every portal route, on a site with
 *   stored results on each read path (profile, weeks, gap list, done plan),
 *   makes 0 calls to the vendor, snapshot, country, page fetch and brief
 *   writer modules, and adds no run, profile, snapshot, plan, check or build.
 */

export interface ClientSiteSummary {
  domainId: string;
  hostname: string;
  displayName: string;
  score: number | null;
  visibilityPct: number | null;
}

/** The fields of the visibility overview that a client sees. No setup, progress or Search Console data. */
export type ClientVisibility = Pick<
  AiVisibilityOverview,
  'state' | 'latestWeek' | 'series' | 'markers' | 'topSources'
>;

export type ClientGapList = Omit<GapList, 'briefsLeft' | 'monthLabel'>;

export interface PortalHeader {
  agency: { label: string; logo: string | null; accent: string };
  clientName: string;
}

/** The live sites of the client of this login: in the client, the client and the site are the owner's, not paused, not archived. */
export function liveSitesOf(clientId: string, ownerId: string, ...extra: SQL[]) {
  return db
    .select({ domain: domains })
    .from(clientSites)
    .innerJoin(clients, eq(clients.id, clientSites.clientId))
    .innerJoin(domains, eq(domains.id, clientSites.domainId))
    .where(
      and(
        eq(clientSites.clientId, clientId),
        eq(clients.ownerId, ownerId),
        eq(domains.userId, ownerId),
        isNull(domains.archivedAt),
        isNull(domains.pausedAt),
        ...extra,
      ),
    );
}

/**
 * The site when it is a live (not paused, not archived) site of the owner in
 * the client of this login. Null for anything else: the caller answers one
 * 404 for every miss.
 */
export async function clientSiteOf(account: Account, domainId: string): Promise<Domain | null> {
  if (!account.clientId) return null;
  const [row] = await liveSitesOf(account.clientId, account.ownerId, eq(domains.id, domainId));
  return row?.domain ?? null;
}

/** The latest score of a site: the overall score of its newest complete site analysis. */
export async function clientSiteScore(account: Account, domainId: string): Promise<number | null> {
  const [run] = await listLatestSiteRunsForUser(account.ownerId, [domainId]);
  return run ? extractOverallScore(run.aggregateScores) : null;
}

/**
 * The share of answers that name the brand in the newest week of each site,
 * in one read for all sites. It is the value of
 * getOverview(...).latestWeek.mentionedPct: the newest week of any row of the
 * site, its main row (all engines, not branded), and no value for a site
 * without a profile or with a draft that is not reviewed. A site with no value
 * is not in the map.
 */
async function latestMentionedPcts(domainIds: string[]): Promise<Map<string, number | null>> {
  const newest = db
    .select({
      domainId: aiTrackingWeekly.domainId,
      weekStart: sql<string>`max(${aiTrackingWeekly.weekStart})`.as('newest_week'),
    })
    .from(aiTrackingWeekly)
    .where(inArray(aiTrackingWeekly.domainId, domainIds))
    .groupBy(aiTrackingWeekly.domainId)
    .as('newest');
  const rows = await db
    .select({
      domainId: newest.domainId,
      answers: aiTrackingWeekly.answers,
      mentioned: aiTrackingWeekly.mentioned,
    })
    .from(newest)
    .innerJoin(
      aiTrackingProfiles,
      and(
        eq(aiTrackingProfiles.domainId, newest.domainId),
        or(ne(aiTrackingProfiles.status, 'draft'), isNotNull(aiTrackingProfiles.reviewedAt)),
      ),
    )
    .innerJoin(
      aiTrackingWeekly,
      and(
        eq(aiTrackingWeekly.domainId, newest.domainId),
        eq(aiTrackingWeekly.weekStart, newest.weekStart),
        eq(aiTrackingWeekly.engine, 'all'),
        eq(aiTrackingWeekly.branded, false),
      ),
    );
  return new Map(
    rows.map((r) => [r.domainId, r.answers === 0 ? null : (r.mentioned / r.answers) * 100]),
  );
}

/** The shares of the sites, or no shares when the read fails: the list still shows. No message in the log. */
async function visibilityPcts(domainIds: string[]): Promise<Map<string, number | null>> {
  try {
    return await latestMentionedPcts(domainIds);
  } catch (err) {
    console.error(
      `[ee] client portal visibility read failed (${(err as Error)?.name ?? 'unknown'})`,
    );
    return new Map();
  }
}

/**
 * The live sites of the client, oldest first, with the score and the share of
 * answers that name the brand. 3 reads, whatever the count of sites.
 */
export async function listClientSites(account: Account): Promise<ClientSiteSummary[]> {
  if (!account.clientId) return [];
  const rows = await liveSitesOf(account.clientId, account.ownerId).orderBy(
    asc(domains.createdAt),
    asc(domains.id),
  );
  if (rows.length === 0) return [];
  const ids = rows.map(({ domain }) => domain.id);

  const [runs, pct] = await Promise.all([
    listLatestSiteRunsForUser(account.ownerId, ids),
    visibilityPcts(ids),
  ]);
  const scoreOf = new Map(runs.map((r) => [r.domainId, extractOverallScore(r.aggregateScores)]));

  return rows.map(({ domain }) => ({
    domainId: domain.id,
    hostname: domain.hostname,
    displayName: domain.displayName?.trim() || domain.hostname,
    score: scoreOf.get(domain.id) ?? null,
    visibilityPct: pct.get(domain.id) ?? null,
  }));
}

/** The caller checked the site with clientSiteOf. */
export async function clientVisibility(
  account: Account,
  domainId: string,
  range: OverviewRange,
): Promise<ClientVisibility> {
  const { state, latestWeek, series, markers, topSources } = await getOverview(
    account.ownerId,
    domainId,
    range,
  );
  return { state, latestWeek, series, markers, topSources };
}

/** The list of the week without the brief allowance of the agency. The caller checked the site. */
export async function clientGapList(domainId: string, now: Date): Promise<ClientGapList> {
  const {
    briefsLeft: _briefsLeft,
    monthLabel: _monthLabel,
    ...rest
  } = await getGapList(domainId, now);
  return rest;
}

/** One brief of the site, or null when the brief is not of this site. The caller checked the site. */
export async function clientBrief(
  domainId: string,
  briefId: string,
  now: Date,
): Promise<BriefView | null> {
  return getBrief(domainId, briefId, now);
}

/**
 * The agency brand and the client name, from the same branding as the reports.
 * With no brand name the label is empty: the account name of a person is never
 * shown to a client. The shell then shows the logo, or a neutral title.
 */
export async function portalHeader(
  account: Account,
  readName: (clientId: string) => Promise<string | null> = readClientName,
): Promise<PortalHeader> {
  const branding = resolveBranding({ plan: account.plan, user: account.owner });
  return {
    agency: {
      label: branding.preparedByName ?? '',
      logo: branding.wordmark.kind === 'logo' ? branding.wordmark.src : null,
      accent: branding.accent,
    },
    clientName: (account.clientId ? await readName(account.clientId) : null) ?? '',
  };
}
