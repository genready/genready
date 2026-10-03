import { randomBytes } from 'crypto';
import { promises as dns } from 'dns';
import { fetchWithTimeout } from '../utils/fetchWithTimeout';
import { db } from '../db';
import { domains, siteAnalyses, type Domain, type InsertDomain } from '@shared/schemas/domains';
import { and, eq, isNull, sql } from 'drizzle-orm';

export type VerificationMethod = 'dns' | 'meta' | 'file';

export type Fetcher = (url: string) => Promise<string>;

export function generateVerificationToken(): string {
  return randomBytes(24).toString('hex');
}

export function normalizeHostname(input: string): string {
  if (!input || typeof input !== 'string') throw new Error('hostname required');
  const trimmed = input.trim().toLowerCase();
  if (!trimmed) throw new Error('hostname required');
  let host: string;
  try {
    if (/^https?:\/\//.test(trimmed)) host = new URL(trimmed).hostname;
    else host = new URL(`http://${trimmed}`).hostname;
  } catch {
    throw new Error(`invalid hostname: ${input}`);
  }
  host = host.replace(/^www\./, '');
  if (!/^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$/.test(host)) {
    throw new Error(`invalid hostname: ${input}`);
  }
  return host;
}

export async function verifyDns(
  hostname: string,
  token: string,
  resolver: (hostname: string) => Promise<string[][]> = dns.resolveTxt,
): Promise<boolean> {
  try {
    const records = await resolver(hostname);
    const flat = records.flat().join(' ');
    return flat.includes(`genready-verification=${token}`);
  } catch {
    return false;
  }
}

export async function verifyMeta(
  hostname: string,
  token: string,
  fetcher: Fetcher = defaultTextFetcher,
): Promise<boolean> {
  try {
    const html = await fetcher(`https://${hostname}/`);
    const re = new RegExp(
      `<meta(?=[^>]*name=["']genready-site-verification["'])(?=[^>]*content=["']${escapeRegex(token)}["'])[^>]*>`,
      'i',
    );
    return re.test(html);
  } catch {
    return false;
  }
}

export async function verifyFile(
  hostname: string,
  token: string,
  fetcher: Fetcher = defaultTextFetcher,
): Promise<boolean> {
  try {
    const body = await fetcher(`https://${hostname}/.well-known/genready-${token}.txt`);
    return body.trim() === token;
  } catch {
    return false;
  }
}

async function defaultTextFetcher(url: string): Promise<string> {
  const resp = await fetchWithTimeout(url, {}, 8000);
  if (!resp.ok) throw new Error(`fetch failed: ${resp.status}`);
  return await resp.text();
}

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// ---- Repository functions ----

export async function createDomain(
  userId: string,
  hostname: string,
  displayName?: string,
): Promise<Domain> {
  const normalized = normalizeHostname(hostname);
  const token = generateVerificationToken();
  const values: InsertDomain = {
    userId,
    hostname: normalized,
    displayName: displayName ?? normalized,
    verificationToken: token,
  };
  const [row] = await db.insert(domains).values(values).returning();
  return row;
}

export async function listDomainsForUser(userId: string): Promise<Domain[]> {
  return db
    .select()
    .from(domains)
    .where(and(eq(domains.userId, userId), isNull(domains.archivedAt)));
}

export interface LatestSiteRun {
  domainId: string;
  aggregateScores: unknown;
  completedAt: Date | null;
}

export type DomainWithLatestScore = Domain & {
  latestScore: number | null;
  lastAnalyzedAt: string | null;
};

export function extractOverallScore(aggregateScores: unknown): number | null {
  const overall = (aggregateScores as { overall?: unknown } | null)?.overall;
  return typeof overall === 'number' && Number.isFinite(overall) ? Math.round(overall) : null;
}

export function attachLatestScores(
  list: readonly Domain[],
  runs: readonly LatestSiteRun[],
): DomainWithLatestScore[] {
  const byDomain = new Map(runs.map((r) => [r.domainId, r]));
  return list.map((d) => {
    const run = byDomain.get(d.id);
    return {
      ...d,
      latestScore: run ? extractOverallScore(run.aggregateScores) : null,
      lastAnalyzedAt: run?.completedAt ? run.completedAt.toISOString() : null,
    };
  });
}

// One row per domain: the user's most recent completed site analysis.
export async function listLatestSiteRunsForUser(userId: string): Promise<LatestSiteRun[]> {
  return db
    .selectDistinctOn([siteAnalyses.domainId], {
      domainId: siteAnalyses.domainId,
      aggregateScores: siteAnalyses.aggregateScores,
      completedAt: siteAnalyses.completedAt,
    })
    .from(siteAnalyses)
    .where(and(eq(siteAnalyses.userId, userId), eq(siteAnalyses.status, 'complete')))
    .orderBy(siteAnalyses.domainId, sql`${siteAnalyses.completedAt} DESC NULLS LAST`);
}

/**
 * A live (not deleted) domain by id. Deleting a site archives the row, and
 * every route resolves domains through here, so archived rows read as missing:
 * a deleted site can't be opened, verified or analysed by its old URL.
 */
export async function getDomain(id: string): Promise<Domain | null> {
  const rows = await db
    .select()
    .from(domains)
    .where(and(eq(domains.id, id), isNull(domains.archivedAt)));
  return rows[0] ?? null;
}

/**
 * The caller's site analysis, provided its site still exists. Deleting a site
 * archives the domain row but leaves its runs, so run routes look them up
 * through the domain: a deleted site's runs, issues, fix plan and PDF stop
 * resolving along with the site.
 */
export async function getOwnedSiteAnalysis(
  id: string,
  userId: string,
): Promise<typeof siteAnalyses.$inferSelect | null> {
  const rows = await db
    .select({ run: siteAnalyses })
    .from(siteAnalyses)
    .innerJoin(domains, eq(domains.id, siteAnalyses.domainId))
    .where(
      and(eq(siteAnalyses.id, id), eq(siteAnalyses.userId, userId), isNull(domains.archivedAt)),
    );
  return rows[0]?.run ?? null;
}

export async function archiveDomain(id: string, userId: string): Promise<void> {
  await db
    .update(domains)
    .set({ archivedAt: new Date() })
    .where(and(eq(domains.id, id), eq(domains.userId, userId)));
}

/** Set (or clear, with null) the client this domain's reports are prepared for. */
export async function updateDomainClientName(
  id: string,
  userId: string,
  clientName: string | null,
): Promise<Domain | null> {
  const [row] = await db
    .update(domains)
    .set({ clientName })
    .where(and(eq(domains.id, id), eq(domains.userId, userId)))
    .returning();
  return row ?? null;
}

export async function runVerification(
  domain: Domain,
  method: VerificationMethod,
): Promise<'verified' | 'failed'> {
  let ok = false;
  switch (method) {
    case 'dns':
      ok = await verifyDns(domain.hostname, domain.verificationToken);
      break;
    case 'meta':
      ok = await verifyMeta(domain.hostname, domain.verificationToken);
      break;
    case 'file':
      ok = await verifyFile(domain.hostname, domain.verificationToken);
      break;
  }

  const now = new Date();
  if (ok) {
    await db
      .update(domains)
      .set({
        verificationStatus: 'verified',
        verificationMethod: method,
        verifiedAt: now,
        lastVerificationCheck: now,
      })
      .where(eq(domains.id, domain.id));
    return 'verified';
  }
  await db
    .update(domains)
    .set({ verificationStatus: 'failed', lastVerificationCheck: now })
    .where(eq(domains.id, domain.id));
  return 'failed';
}

export async function findVerifiedDomainForUrl(
  userId: string,
  url: string,
): Promise<Domain | null> {
  let host: string;
  try {
    host = normalizeHostname(new URL(url).hostname);
  } catch {
    return null;
  }
  const rows = await db
    .select()
    .from(domains)
    .where(
      and(
        eq(domains.userId, userId),
        eq(domains.hostname, host),
        eq(domains.verificationStatus, 'verified'),
        isNull(domains.archivedAt),
      ),
    );
  return rows[0] ?? null;
}
