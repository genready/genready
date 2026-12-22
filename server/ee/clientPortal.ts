import { and, asc, eq, isNull, type SQL } from 'drizzle-orm';
import { clients, clientSites } from '@shared/schemas/agency';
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
 * The reads of the client portal. The portal is read-only: this file calls no
 * function that can reach a vendor, queue a job or create a run, a profile or
 * a snapshot (server/tests/eeImports.test.ts keeps the imports honest, and
 * agencyCloro.db.test.ts counts the calls). Each read below is a plain
 * database read of results that are already stored.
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

/** Sites that run getOverview at the same time on the list page. */
const OVERVIEW_BATCH = 5;

/** The live sites of the client of this login: in the client, the client and the site are the owner's, not paused, not archived. */
function liveSitesOf(clientId: string, ownerId: string, ...extra: SQL[]) {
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
  const runs = await listLatestSiteRunsForUser(account.ownerId);
  const run = runs.find((r) => r.domainId === domainId);
  return run ? extractOverallScore(run.aggregateScores) : null;
}

async function visibilityPctOf(ownerId: string, domainId: string): Promise<number | null> {
  try {
    const overview = await getOverview(ownerId, domainId, '12w');
    return overview.latestWeek?.mentionedPct ?? null;
  } catch (err) {
    // One site without a readable overview must not hide the others. No message in the log.
    console.error(
      `[ee] client portal visibility read failed (${(err as Error)?.name ?? 'unknown'})`,
    );
    return null;
  }
}

/** The live sites of the client, oldest first, with the score and the share of answers that name the brand. */
export async function listClientSites(account: Account): Promise<ClientSiteSummary[]> {
  if (!account.clientId) return [];
  const rows = await liveSitesOf(account.clientId, account.ownerId).orderBy(
    asc(domains.createdAt),
    asc(domains.id),
  );
  if (rows.length === 0) return [];

  const runs = await listLatestSiteRunsForUser(account.ownerId);
  const scoreOf = new Map(runs.map((r) => [r.domainId, extractOverallScore(r.aggregateScores)]));

  const pct = new Map<string, number | null>();
  for (let i = 0; i < rows.length; i += OVERVIEW_BATCH) {
    const batch = rows.slice(i, i + OVERVIEW_BATCH);
    const values = await Promise.all(
      batch.map(({ domain }) => visibilityPctOf(account.ownerId, domain.id)),
    );
    batch.forEach(({ domain }, k) => pct.set(domain.id, values[k]));
  }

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

/** The agency brand and the client name, from the same branding as the reports. */
export async function portalHeader(
  account: Account,
  readName: (clientId: string) => Promise<string | null> = readClientName,
): Promise<PortalHeader> {
  const branding = resolveBranding({ plan: account.plan, user: account.owner });
  return {
    agency: {
      label: branding.preparedByName,
      logo: branding.wordmark.kind === 'logo' ? branding.wordmark.src : null,
      accent: branding.accent,
    },
    clientName: (account.clientId ? await readName(account.clientId) : null) ?? '',
  };
}
