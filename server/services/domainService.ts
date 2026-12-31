import { randomBytes } from 'crypto';
import { fetchWithTimeout } from '../utils/fetchWithTimeout';
import { readBoundedBody } from '../utils/boundedBody';
import { resolveTxtAuthoritative } from './authoritativeTxt';
import { db } from '../db';
import { domains, siteAnalyses, type Domain, type InsertDomain } from '@shared/schemas/domains';
import { users } from '@shared/schemas/auth';
import { siteReportAccess } from '../utils/siteReportAccess';
import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import { effectiveSiteLimit, getPlanLimits } from '@shared/plans';
import { openTags } from '../workers/analysis/htmlStrip';
import { checkSearchConsoleOwnership } from './searchConsole/verification';
import { isSearchConsoleConfigured } from './searchConsole/googleClient';
import { isSelfHosted } from '../selfHost/mode';
import { linkCloudflareSoon } from './aiBots/linkSoon';

export type VerificationMethod = 'dns' | 'meta' | 'file' | 'wordpress' | 'search_console';

/**
 * A Search Console check that fails for a reason on the provider or GenReady
 * side keeps the domain verified for this many days after its last good check.
 * After that the proof counts as lost.
 */
export const SEARCH_CONSOLE_TRANSIENT_GRACE_DAYS = 21;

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

/** What a verification check found, in words the user can act on. */
export interface VerificationCheck {
  ok: boolean;
  detail: string;
  /** The check could not run (a provider outage). The old state is kept. */
  transient?: boolean;
}

const DNS_DELAY_HINT = 'DNS changes can take up to an hour to appear.';

export async function checkDns(
  hostname: string,
  token: string,
  // The domain's own name servers, so a cached "no record" from an early
  // Verify click cannot hide a record for the zone's negative TTL.
  resolver: (hostname: string) => Promise<string[][]> = resolveTxtAuthoritative,
): Promise<VerificationCheck> {
  const expected = `genready-verification=${token}`;
  let records: string[][];
  try {
    records = await resolver(hostname);
  } catch (err) {
    const code = (err as { code?: string }).code;
    if (code === 'ENODATA' || code === 'ENOTFOUND') {
      return { ok: false, detail: `No TXT records found on ${hostname}. ${DNS_DELAY_HINT}` };
    }
    return {
      ok: false,
      detail: `Could not look up TXT records for ${hostname}. ${DNS_DELAY_HINT}`,
    };
  }
  const values = records.map((r) => r.join(''));
  if (values.some((v) => v.includes(expected))) {
    return { ok: true, detail: `Found the TXT record on ${hostname}.` };
  }
  return {
    ok: false,
    detail: `Found ${values.length} TXT record${values.length === 1 ? '' : 's'} on ${hostname}, but none is ${expected}. ${DNS_DELAY_HINT}`,
  };
}

export async function checkMeta(
  hostname: string,
  token: string,
  fetcher: Fetcher = defaultTextFetcher,
): Promise<VerificationCheck> {
  const page = `https://${hostname}/`;
  let html: string;
  try {
    // A cache-busting query: a page cache (WordPress, a CDN) can keep serving
    // the homepage from before the tag was added, which failed real attempts.
    html = await fetcher(`${page}?genready-verify=${Date.now()}`);
  } catch (err) {
    return { ok: false, detail: `Could not load ${page} (${(err as Error).message}).` };
  }
  // Each <meta> tag on its own: one regex across the tag was quadratic (audit run-3).
  const tags = openTags(html, 'meta').filter((tag) =>
    /name=["']genready-site-verification["']/i.test(tag),
  );
  const match = new RegExp(`content=["']${escapeRegex(token)}["']`, 'i');
  if (tags.some((tag) => match.test(tag))) {
    return { ok: true, detail: `Found the meta tag on ${page}.` };
  }
  if (tags.length > 0) {
    return {
      ok: false,
      detail: `${page} has a genready-site-verification meta tag, but with a different token. Replace its content with this site's token.`,
    };
  }
  return {
    ok: false,
    detail: `Loaded ${page}, but its HTML has no genready-site-verification meta tag. If you just added it, purge your site's page cache and try again.`,
  };
}

/**
 * Method 'wordpress' (spec R4, 8.4): the plugin keeps the meta tag on the
 * homepage, so the re-check reads it like 'meta'. The proof that verified
 * the site may have asked www.<hostname>, and normalizeHostname dropped the
 * www., so a homepage that cannot load on the bare host is read once on www.
 */
export async function checkPluginMeta(
  hostname: string,
  token: string,
  fetcher: Fetcher = defaultTextFetcher,
): Promise<VerificationCheck> {
  let bareLoaded = true;
  const watching: Fetcher = async (url) => {
    try {
      return await fetcher(url);
    } catch (err) {
      bareLoaded = false;
      throw err;
    }
  };
  const bare = await checkMeta(hostname, token, watching);
  if (bare.ok || bareLoaded) return bare;
  const www = await checkMeta(`www.${hostname}`, token, fetcher);
  return www.ok ? www : bare;
}

export async function checkFile(
  hostname: string,
  token: string,
  fetcher: Fetcher = defaultTextFetcher,
): Promise<VerificationCheck> {
  const url = `https://${hostname}/.well-known/genready-${token}.txt`;
  let body: string;
  try {
    body = await fetcher(url);
  } catch (err) {
    return { ok: false, detail: `Could not load ${url} (${(err as Error).message}).` };
  }
  if (body.trim() === token) {
    return { ok: true, detail: `Found the file at ${url}.` };
  }
  return {
    ok: false,
    detail: `${url} loads, but it does not contain the token. The file must contain only the token.`,
  };
}

export async function verifyDns(
  hostname: string,
  token: string,
  resolver: (hostname: string) => Promise<string[][]> = resolveTxtAuthoritative,
): Promise<boolean> {
  return (await checkDns(hostname, token, resolver)).ok;
}

export async function verifyMeta(
  hostname: string,
  token: string,
  fetcher: Fetcher = defaultTextFetcher,
): Promise<boolean> {
  return (await checkMeta(hostname, token, fetcher)).ok;
}

export async function verifyFile(
  hostname: string,
  token: string,
  fetcher: Fetcher = defaultTextFetcher,
): Promise<boolean> {
  return (await checkFile(hostname, token, fetcher)).ok;
}

// A verification tag sits in the <head> and the verification file is a few
// bytes, so a short prefix is enough. The cap and the deadline cover the body,
// which fetchWithTimeout's timer does not (security audit run-2).
const VERIFY_MAX_BYTES = 512 * 1024;
const VERIFY_TIMEOUT_MS = 8000;

async function defaultTextFetcher(url: string): Promise<string> {
  const deadline = Date.now() + VERIFY_TIMEOUT_MS;
  const resp = await fetchWithTimeout(
    url,
    { headers: { 'Cache-Control': 'no-cache' } },
    VERIFY_TIMEOUT_MS,
  );
  if (!resp.ok) {
    void resp.body?.cancel().catch(() => undefined);
    throw new Error(`fetch failed: ${resp.status}`);
  }
  return (await readBoundedBody(resp, VERIFY_MAX_BYTES, deadline)).body;
}

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// ---- Repository functions ----

/**
 * The account's live site with this hostname, if it already has one. Input is
 * normalized first, so "https://WWW.Example.com/" matches "example.com".
 * Throws on an invalid hostname, like normalizeHostname.
 */
export function findSameSite<T extends { hostname: string }>(
  existing: T[],
  input: string,
): { hostname: string; match: T | undefined } {
  const hostname = normalizeHostname(input);
  return { hostname, match: existing.find((d) => d.hostname === hostname) };
}

/**
 * Insert a live row for this account and hostname, or nothing when one
 * already exists. uq_domains_user_hostname makes the check and the insert one
 * statement, so two requests racing for the same site cannot both add it.
 * Returns null when the row was already there.
 */
export async function insertDomainIfAbsent(
  userId: string,
  hostname: string,
  displayName?: string,
): Promise<Domain | null> {
  const normalized = normalizeHostname(hostname);
  const token = generateVerificationToken();
  const values: InsertDomain = {
    userId,
    hostname: normalized,
    displayName: displayName ?? normalized,
    verificationToken: token,
    // The proof of ownership protects other customers of the cloud. A copy has
    // none. No method, so nothing checks the site again and takes it back.
    ...(isSelfHosted() ? { verificationStatus: 'verified', verifiedAt: new Date() } : {}),
  };
  const [row] = await db
    .insert(domains)
    .values(values)
    .onConflictDoNothing({
      target: [domains.userId, domains.hostname],
      where: sql`archived_at IS NULL`,
    })
    .returning();
  return row ?? null;
}

/** The live row this account has for a normalized hostname, if any. */
async function liveDomainFor(userId: string, hostname: string): Promise<Domain | undefined> {
  const [row] = await db
    .select()
    .from(domains)
    .where(
      and(eq(domains.userId, userId), eq(domains.hostname, hostname), isNull(domains.archivedAt)),
    )
    .limit(1);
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

/**
 * One row per domain: the user's most recent completed site analysis. With
 * `domainIds`, only the runs of those domains are read.
 */
export async function listLatestSiteRunsForUser(
  userId: string,
  domainIds?: readonly string[],
): Promise<LatestSiteRun[]> {
  if (domainIds && domainIds.length === 0) return [];
  return db
    .selectDistinctOn([siteAnalyses.domainId], {
      domainId: siteAnalyses.domainId,
      aggregateScores: siteAnalyses.aggregateScores,
      completedAt: siteAnalyses.completedAt,
    })
    .from(siteAnalyses)
    .where(
      and(
        eq(siteAnalyses.userId, userId),
        eq(siteAnalyses.status, 'complete'),
        ...(domainIds ? [inArray(siteAnalyses.domainId, [...domainIds])] : []),
      ),
    )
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

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
type ReadAccess = 'owner' | 'viewer';

/** A live domain the viewer may read (see siteReportAccess), and how. */
export async function getReadableDomain(
  id: string,
  viewerId: string | undefined,
): Promise<{ domain: Domain; access: ReadAccess } | null> {
  if (!UUID_RE.test(id)) return null;
  const rows = await db
    .select({ domain: domains, ownerEmail: users.email })
    .from(domains)
    .innerJoin(users, eq(users.id, domains.userId))
    .where(and(eq(domains.id, id), isNull(domains.archivedAt)));
  const row = rows[0];
  if (!row) return null;
  const access = siteReportAccess(
    { ownerId: row.domain.userId, ownerEmail: row.ownerEmail, sharedAt: row.domain.sharedAt },
    viewerId,
  );
  return access ? { domain: row.domain, access } : null;
}

/** A run of a live domain the viewer may read (see siteReportAccess), and how. */
export async function getReadableSiteAnalysis(
  id: string,
  viewerId: string | undefined,
): Promise<{ run: typeof siteAnalyses.$inferSelect; access: ReadAccess } | null> {
  if (!UUID_RE.test(id)) return null;
  const rows = await db
    .select({
      run: siteAnalyses,
      ownerId: domains.userId,
      ownerEmail: users.email,
      sharedAt: domains.sharedAt,
    })
    .from(siteAnalyses)
    .innerJoin(domains, eq(domains.id, siteAnalyses.domainId))
    .innerJoin(users, eq(users.id, domains.userId))
    .where(and(eq(siteAnalyses.id, id), isNull(domains.archivedAt)));
  const row = rows[0];
  if (!row) return null;
  const access = siteReportAccess(row, viewerId);
  return access ? { run: row.run, access } : null;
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

/** Start or stop the public link of a live site. Null when the user has no such site. */
export async function setDomainShared(
  id: string,
  userId: string,
  on: boolean,
): Promise<Domain | null> {
  if (!UUID_RE.test(id)) return null;
  const [row] = await db
    .update(domains)
    .set({ sharedAt: on ? new Date() : null })
    .where(and(eq(domains.id, id), eq(domains.userId, userId), isNull(domains.archivedAt)))
    .returning();
  return row ?? null;
}

/** The user who holds the live, verified row for a hostname, if any. */
export async function verifiedHolderOf(hostname: string): Promise<string | null> {
  const [row] = await db
    .select({ userId: domains.userId })
    .from(domains)
    .where(
      and(
        eq(domains.hostname, hostname),
        eq(domains.verificationStatus, 'verified'),
        isNull(domains.archivedAt),
      ),
    )
    .limit(1);
  return row?.userId ?? null;
}

/** Postgres unique_violation, whether Drizzle wraps it or not. */
function isUniqueViolation(err: unknown): boolean {
  const e = err as { code?: string; cause?: { code?: string } } | null;
  return e?.code === '23505' || e?.cause?.code === '23505';
}

/** True while a verified domain's last good check is newer than the grace period. */
function withinTransientGrace(domain: Domain): boolean {
  if (domain.verificationStatus !== 'verified') return false;
  const last = domain.lastVerificationCheck ?? domain.verifiedAt;
  if (!last) return false;
  const ageMs = Date.now() - new Date(last).getTime();
  return ageMs < SEARCH_CONSOLE_TRANSIENT_GRACE_DAYS * 24 * 3600 * 1000;
}

export async function runVerification(
  domain: Domain,
  method: VerificationMethod,
): Promise<{ status: 'verified' | 'failed'; detail: string; transient?: boolean }> {
  // Search Console switched off (SEARCH_CONSOLE_ENABLED) or not configured:
  // the check is not available, which is not a lost proof. No Google call,
  // and the row stays as it is, also past the transient grace.
  const selfHosted = isSelfHosted();
  if (!selfHosted && method === 'search_console' && !isSearchConsoleConfigured()) {
    return {
      status: 'failed',
      transient: true,
      detail: 'Verification through Google Search Console is not available right now.',
    };
  }
  const check = selfHosted
    ? { ok: true, detail: 'A self-hosted copy needs no proof of ownership.', transient: false }
    : method === 'dns'
      ? await checkDns(domain.hostname, domain.verificationToken)
      : method === 'meta'
        ? await checkMeta(domain.hostname, domain.verificationToken)
        : method === 'wordpress'
          ? await checkPluginMeta(domain.hostname, domain.verificationToken)
          : method === 'search_console'
            ? await checkSearchConsoleOwnership(domain)
            : await checkFile(domain.hostname, domain.verificationToken);

  // A provider outage proves nothing. Leave the row as it is so the recheck
  // can try again and the owner is not told verification was lost.
  if (!check.ok && check.transient && withinTransientGrace(domain)) {
    return { status: 'failed', detail: check.detail, transient: true };
  }

  const now = new Date();
  if (check.ok) {
    try {
      await db
        .update(domains)
        .set({
          verificationStatus: 'verified',
          // See insertDomainIfAbsent.
          verificationMethod: selfHosted ? null : method,
          verifiedAt: now,
          lastVerificationCheck: now,
        })
        .where(eq(domains.id, domain.id));
      return { status: 'verified', detail: check.detail };
    } catch (err) {
      // A verified hostname is unique (uq_domains_verified_hostname). The
      // check passed, but another account holds the hostname, so say that.
      // Unhandled, this left the request unanswered until a 408.
      if (!isUniqueViolation(err)) throw err;
      await db
        .update(domains)
        .set({ verificationStatus: 'failed', lastVerificationCheck: now })
        .where(eq(domains.id, domain.id));
      const holder = await verifiedHolderOf(domain.hostname);
      return {
        status: 'failed',
        detail:
          holder === domain.userId
            ? `${domain.hostname} is already verified in your account. Open it from your Sites list.`
            : isSelfHosted()
              ? `Another account on this server already has ${domain.hostname}.`
              : `Another GenReady account has already verified ${domain.hostname}. If this site is yours, contact support@genready.ai.`,
      };
    }
  }
  await db
    .update(domains)
    .set({ verificationStatus: 'failed', lastVerificationCheck: now })
    .where(eq(domains.id, domain.id));
  return { status: 'failed', detail: check.detail };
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

export type EnsureDomainResult =
  | { ok: true; domain: Domain; created: boolean }
  | {
      ok: false;
      reason: 'limit_reached';
      plan: string;
      /** The sites the account may track now. During an Agency trial this is the trial cap. */
      limit: number;
      /** true when the trial cap, not the plan size, is the limit. */
      trial: boolean;
      /** End of the trial when `trial` is true, else null. */
      trialEndsAt: Date | null;
    }
  | { ok: false; reason: 'verified_elsewhere' }
  | { ok: false; reason: 'invalid_hostname' };

async function markConnected(
  id: string,
  connectedVia: 'wordpress',
  pluginVersion: string | null | undefined,
): Promise<void> {
  await db
    .update(domains)
    .set({
      connectedVia,
      pluginVersion: pluginVersion ?? null,
      lastSeenAt: new Date(),
    })
    .where(eq(domains.id, id));
}

interface EnsureDomainInput {
  userId: string;
  plan: string;
  /** users.trial_ends_at: an Agency trial caps the sites at 10. */
  trialEndsAt: Date | null;
  hostname: string;
  displayName?: string | null;
  connectedVia?: 'wordpress' | null;
  pluginVersion?: string | null;
}

/** The answer for a site the account already has. */
async function useExistingDomain(
  match: Domain,
  input: EnsureDomainInput,
): Promise<EnsureDomainResult> {
  // The display name is never changed here, so connecting a site that is
  // already on the account never renames it.
  if (input.connectedVia) {
    await markConnected(match.id, input.connectedVia, input.pluginVersion);
  }
  return { ok: true, domain: match, created: false };
}

/**
 * Add a site to an account, or return the row it already has. Applies the
 * plan limit and refuses a hostname that another account has verified. Shared
 * by the web route and the WordPress consent screen. Safe when two requests
 * add the same site at once: exactly one of them gets created: true.
 */
export async function ensureDomainForUser(input: EnsureDomainInput): Promise<EnsureDomainResult> {
  const existing = await listDomainsForUser(input.userId);
  let same: { hostname: string; match: Domain | undefined };
  try {
    same = findSameSite(existing, input.hostname);
  } catch {
    return { ok: false, reason: 'invalid_hostname' };
  }
  if (same.match) return useExistingDomain(same.match, input);
  // A paused site holds no place: only the unpaused sites count toward the limit.
  const limit = effectiveSiteLimit(input.plan, input.trialEndsAt, new Date());
  const unpaused = existing.filter((site) => !site.pausedAt).length;
  if (limit !== null && unpaused >= limit) {
    const trial = limit < (getPlanLimits(input.plan).monitoredDomains ?? limit);
    return {
      ok: false,
      reason: 'limit_reached',
      plan: input.plan,
      limit,
      trial,
      trialEndsAt: trial ? input.trialEndsAt : null,
    };
  }
  const holder = await verifiedHolderOf(same.hostname);
  if (holder && holder !== input.userId) return { ok: false, reason: 'verified_elsewhere' };
  let taken = false;
  const domain = await insertDomainIfAbsent(
    input.userId,
    same.hostname,
    input.displayName ?? undefined,
  ).catch((err: unknown) => {
    // Only a self-hosted copy inserts verified rows, and a verified hostname is unique.
    if (!isUniqueViolation(err)) throw err;
    taken = true;
    return null;
  });
  if (!domain) {
    // Another request added this site between our read and our insert.
    const raced = await liveDomainFor(input.userId, same.hostname);
    if (!raced && taken) return { ok: false, reason: 'verified_elsewhere' };
    if (!raced) throw new Error('Domain insert conflicted but no live row was found');
    return useExistingDomain(raced, input);
  }
  if (input.connectedVia) await markConnected(domain.id, input.connectedVia, input.pluginVersion);
  // The new site is verified already, so no later step does this.
  if (isSelfHosted()) linkCloudflareSoon(input.userId);
  return { ok: true, domain, created: true };
}
