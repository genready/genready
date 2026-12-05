import { db } from '../db';
import { analysisReports, deletedScanTombstones } from '@shared/schemas/reports';
import { apiUsageLog } from '@shared/schemas/api';
import { sql, and, eq, gte, lt, desc, inArray, isNotNull, not, type SQL } from 'drizzle-orm';
import {
  getPlanLimits,
  getDomainLimits,
  RESCANS_PER_SITE_PER_DAY,
  type PlanName,
} from '@shared/plans';
import { siteAnalyses } from '@shared/schemas/domains';
import { findVerifiedDomainForUrl } from './domainService';
import { storage } from '../storage';
import { getAnniversaryMonthBounds, getCalendarMonthBounds } from './billingWindow';
import { getNextUtcMidnight } from './scanGuardrails';

export interface UsageInfo {
  used: number;
  limit: number | null;
  remaining: number | null;
  isUnlimited: boolean;
}

export interface ReportAndApiUsage {
  apiCredits: UsageInfo;
  plan: string;
}

export interface OverLimitInfo {
  overLimit: boolean;
  usage: { used: number; limit: number | null };
}

/**
 * Resolve the active monthly window for a user or anonymous session.
 * - Registered users → anniversary of their createdAt
 * - Anonymous users (sessionId only) → calendar month UTC
 */
async function resolveMonthBounds(userId?: string): Promise<{ start: Date; end: Date }> {
  if (userId) {
    const user = await storage.getUser(userId);
    if (user?.createdAt) {
      return getAnniversaryMonthBounds(new Date(user.createdAt));
    }
  }
  return getCalendarMonthBounds();
}

/**
 * Resolve effective plan for a user. Admin role → internal plan.
 */
export function resolveEffectivePlan(userPlan?: string | null, userRole?: string): PlanName {
  if (userRole === 'admin') return 'internal';
  return (userPlan || 'free') as PlanName;
}

function buildUsageInfo(used: number, limit: number | null): UsageInfo {
  const isUnlimited = limit === null;
  return {
    used,
    limit,
    remaining: isUnlimited ? null : Math.max(0, limit - used),
    isUnlimited,
  };
}

/**
 * Reports created today, excluding content-hash cache clones (they cost
 * nothing and shouldn't count against the daily fair-use guardrail).
 */
export async function countTodayNonCachedReports(userId: string): Promise<number> {
  const now = new Date();
  const startOfDay = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 0, 0, 0, 0),
  );
  const endOfDay = getNextUtcMidnight(now);
  const result = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(analysisReports)
    .where(
      and(
        eq(analysisReports.userId, userId),
        eq(analysisReports.fromCache, false),
        gte(analysisReports.createdAt, startOfDay),
        lt(analysisReports.createdAt, endOfDay),
      ),
    );
  // Fresh scans deleted today still count, or deleting would refill the cap.
  const deleted = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(deletedScanTombstones)
    .where(todayTombstoneConditions(userId, startOfDay, endOfDay));
  return (result[0]?.count ?? 0) + (deleted[0]?.count ?? 0);
}

export function todayTombstoneConditions(userId: string, start: Date, end: Date): SQL {
  return and(
    eq(deletedScanTombstones.userId, userId),
    gte(deletedScanTombstones.scannedAt, start),
    lt(deletedScanTombstones.scannedAt, end),
  ) as SQL;
}

/**
 * Successful fix verifications this UTC day.
 *
 * Verification is deliberately not billed as an API credit: an agent that
 * cannot afford to re-check its own work will not iterate. It still needs a
 * ceiling, since each call fetches the customer's site, so it is metered per
 * day from the usage log rather than from the credit balance.
 */
export async function countVerifyChecksToday(userId: string, now: Date = new Date()) {
  const dayStart = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 0, 0, 0, 0),
  );

  const result = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(apiUsageLog)
    .where(
      and(
        eq(apiUsageLog.userId, userId),
        eq(apiUsageLog.endpoint, '/findings/verify'),
        eq(apiUsageLog.method, 'POST'),
        gte(apiUsageLog.statusCode, 200),
        lt(apiUsageLog.statusCode, 300),
        gte(apiUsageLog.createdAt, dayStart),
      ),
    );

  return result[0]?.count ?? 0;
}

/**
 * Conditions selecting BILLABLE API calls: successful (2xx) POST /analyze
 * requests within a billing period. 4xx/5xx/429 responses are logged for
 * analytics but must never consume a credit.
 */
export function billableApiCallConditions(userId: string, start: Date, end: Date) {
  return and(
    eq(apiUsageLog.userId, userId),
    eq(apiUsageLog.endpoint, '/analyze'),
    eq(apiUsageLog.method, 'POST'),
    gte(apiUsageLog.statusCode, 200),
    lt(apiUsageLog.statusCode, 300),
    gte(apiUsageLog.createdAt, start),
    lt(apiUsageLog.createdAt, end),
  );
}

/**
 * Site analyses an API key started in a period. Each page they scan uses a
 * credit, as the API and the MCP tool tell the caller; runs started from the
 * dashboard are part of the plan and cost none.
 */
export function apiSitePageConditions(userId: string, start: Date, end: Date): SQL {
  return and(
    eq(siteAnalyses.userId, userId),
    isNotNull(siteAnalyses.apiKeyId),
    gte(siteAnalyses.createdAt, start),
    lt(siteAnalyses.createdAt, end),
  ) as SQL;
}

/**
 * API credits used this month: successful POST /analyze calls, plus every
 * page scanned by a site analysis an API key started.
 */
async function countMonthlyApiCredits(userId: string): Promise<number> {
  const { start, end } = await resolveMonthBounds(userId);

  const result = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(apiUsageLog)
    .where(billableApiCallConditions(userId, start, end));
  // A run that is queued, analyzing or paused holds the pages it plans to
  // scan, not only the ones it finished. Otherwise two runs started close
  // together both planned against the same credits left.
  const pages = await db
    .select({
      pages: sql<number>`coalesce(sum(case
        when ${siteAnalyses.status} in ('queued', 'analyzing', 'paused')
        then greatest(${siteAnalyses.completedPages}, ${siteAnalyses.totalPages})
        else ${siteAnalyses.completedPages} end), 0)::int`,
    })
    .from(siteAnalyses)
    .where(apiSitePageConditions(userId, start, end));

  return (result[0]?.count ?? 0) + (pages[0]?.pages ?? 0);
}

/**
 * Get API call usage for API v1.
 */
export async function getMonthlyApiCreditUsage(plan: string, userId: string): Promise<UsageInfo> {
  const limits = getPlanLimits(plan);
  const used = await countMonthlyApiCredits(userId);
  return buildUsageInfo(used, limits.apiCallsPerMonth);
}

/**
 * Get combined usage info. Web-UI scans are unlimited under the pivot model,
 * so this only surfaces the monthly API-call allowance; the daily fair-use
 * guardrail is enforced separately in POST /api/analyze.
 */
export async function getFullUsage(
  plan: string,
  userId?: string,
  _sessionId?: string,
): Promise<ReportAndApiUsage> {
  const limits = getPlanLimits(plan);
  const apiCreditCount = userId ? await countMonthlyApiCredits(userId) : 0;

  return {
    apiCredits: buildUsageInfo(apiCreditCount, limits.apiCallsPerMonth),
    plan,
  };
}

export type ApiCreditReservation =
  | { reserved: true; logId: number; usage: { used: number; limit: number | null } }
  | { reserved: false; logId: null; usage: { used: number; limit: number | null } };

/**
 * Takes one API credit for a POST /analyze call before the scan starts.
 *
 * The credit row used to be written when the response finished, up to 90
 * seconds later with waitForCompletion, so every request in a burst passed the
 * check. Now the row goes in first and the count runs after it. Of any set of
 * requests that pass, the one that inserted last counted all of their rows, so
 * no more than the limit can pass. Near the limit, parallel requests can see
 * each other's rows and all refuse; that costs a retry, never a credit.
 *
 * The row starts as a 202. The request writes its real status when it ends
 * (`finishApiUsage`), so a request that fails stops counting, as before.
 * `usage.used` is the count before this call, as the old check reported it.
 */
export async function reserveApiCredit(
  plan: string,
  entry: { userId: string; apiKeyId: string | null; ip?: string; userAgent?: string },
): Promise<ApiCreditReservation> {
  const [row] = await db
    .insert(apiUsageLog)
    .values({ ...entry, endpoint: '/analyze', method: 'POST', statusCode: 202, responseTimeMs: 0 })
    .returning({ id: apiUsageLog.id });
  const release = () => db.delete(apiUsageLog).where(eq(apiUsageLog.id, row.id));

  let usage: UsageInfo;
  try {
    usage = await getMonthlyApiCreditUsage(plan, entry.userId);
  } catch (err) {
    // The caller never learns the row id, so a 202 left here would cost a credit.
    await release().catch(() => {});
    throw err;
  }
  const before = { used: usage.used - 1, limit: usage.limit };

  if (!usage.isUnlimited && usage.used > usage.limit!) {
    await release();
    return { reserved: false, logId: null, usage: before };
  }
  return { reserved: true, logId: row.id, usage: before };
}

/**
 * Check if the user is over their monthly API-call allowance (API v1).
 * All plans carry a real monthly allowance (free 25, pro 500, agency 3000);
 * `internal` is unlimited.
 */
export async function isApiCreditOverLimit(plan: string, userId: string): Promise<OverLimitInfo> {
  const usage = await getMonthlyApiCreditUsage(plan, userId);
  if (usage.isUnlimited) {
    return { overLimit: false, usage: { used: usage.used, limit: null } };
  }

  return {
    overLimit: usage.used >= usage.limit!,
    usage: { used: usage.used, limit: usage.limit },
  };
}

export async function getMonthPeriod(
  userId?: string,
): Promise<{ periodStart: string; periodEnd: string }> {
  const { start, end } = await resolveMonthBounds(userId);
  const lastDay = new Date(end.getTime() - 86400000);
  return {
    periodStart: start.toISOString().split('T')[0],
    periodEnd: lastDay.toISOString().split('T')[0],
  };
}

// ── Domain-aware quota checks ─────────────────────────────────────────────

export interface CanScanUrlInput {
  userId: string;
  plan: string;
  url: string;
}

export type CanScanUrlReason = 'within_registered_domain' | 'no_registered_domain';

export interface CanScanUrlResult {
  allowed: boolean;
  reason: CanScanUrlReason;
  domainId?: string;
}

/**
 * Scans are unlimited under the pivot model (subject only to the daily
 * fair-use guardrail enforced in POST /api/analyze). This helper now only
 * resolves whether the URL falls under one of the user's verified domains,
 * so the caller can attribute the report to that domain.
 */
export async function canScanUrl(input: CanScanUrlInput): Promise<CanScanUrlResult> {
  const domain = await findVerifiedDomainForUrl(input.userId, input.url);
  if (domain) {
    return { allowed: true, reason: 'within_registered_domain', domainId: domain.id };
  }
  return { allowed: true, reason: 'no_registered_domain' };
}

export interface CanStartSiteAnalysisInput {
  userId: string;
  plan: string;
  domainId: string;
}

export interface CanStartSiteAnalysisResult {
  allowed: boolean;
  reason?: string;
  nextAvailable?: Date;
}

export async function canStartSiteAnalysis(
  input: CanStartSiteAnalysisInput,
): Promise<CanStartSiteAnalysisResult> {
  const limits = getDomainLimits(input.plan);

  if (limits.siteAnalysesPerMonth === null) {
    return { allowed: true };
  }

  if (limits.siteAnalysesPerMonth === 0) {
    return { allowed: false, reason: 'plan_does_not_include_site_analysis' };
  }

  // 'weekly': one full run per site in 7 days.
  const rows = await db
    .select({ createdAt: siteAnalyses.createdAt })
    .from(siteAnalyses)
    .where(weeklySiteRunConditions(input.userId, input.domainId))
    .orderBy(desc(siteAnalyses.createdAt))
    .limit(1);
  const lastRun = rows[0]?.createdAt ?? null;
  if (!lastRun) return { allowed: true };
  const sevenDaysMs = 7 * 24 * 3600 * 1000;
  const lastMs = new Date(lastRun).getTime();
  if (Date.now() - lastMs < sevenDaysMs) {
    return {
      allowed: false,
      reason: 'weekly_cap_reached',
      nextAvailable: new Date(lastMs + sevenDaysMs),
    };
  }
  return { allowed: true };
}

/**
 * The full runs that count toward the weekly limit of a site. Matched by
 * hostname, not domain id: archiving and re-adding a site makes a new domain
 * row. A run that failed before it scanned a page does not count.
 */
/**
 * Runs of every domain row this user has for the domain's hostname. Archiving
 * then re-adding a site makes a new domain id, so a lookup by id alone starts
 * the limits again from zero.
 */
function sameSiteRuns(userId: string, domainId: string): SQL {
  return sql`${siteAnalyses.domainId} in (select id from domains where user_id = ${userId}
      and hostname = (select hostname from domains where id = ${domainId}))`;
}

export function weeklySiteRunConditions(userId: string, domainId: string): SQL {
  return and(
    sameSiteRuns(userId, domainId),
    eq(siteAnalyses.kind, 'full'),
    not(and(eq(siteAnalyses.status, 'failed'), eq(siteAnalyses.completedPages, 0))!),
  ) as SQL;
}

/** Runs that are working right now. Paused and uncurated runs can wait for days, so they do not block. */
const ACTIVE_RUN_STATUSES = ['discovering', 'queued', 'analyzing'];

/**
 * Whether a re-scan (re-checking the pages behind an issue after a fix) may
 * start. Re-scans are separate from the weekly site analysis: any plan that
 * includes site analysis gets RESCANS_PER_SITE_PER_DAY per site per UTC day,
 * and none starts while another run of the same site is working.
 */
export async function canStartRescan(
  input: CanStartSiteAnalysisInput,
): Promise<CanStartSiteAnalysisResult> {
  if (getDomainLimits(input.plan).siteAnalysesPerMonth === 0) {
    return { allowed: false, reason: 'plan_does_not_include_site_analysis' };
  }

  const active = await db
    .select({ id: siteAnalyses.id })
    .from(siteAnalyses)
    .where(
      and(
        sameSiteRuns(input.userId, input.domainId),
        inArray(siteAnalyses.status, ACTIVE_RUN_STATUSES),
      ),
    )
    .limit(1);
  if (active.length > 0) return { allowed: false, reason: 'run_in_progress' };

  const now = new Date();
  const startOfDay = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const rows = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(siteAnalyses)
    .where(
      and(
        sameSiteRuns(input.userId, input.domainId),
        eq(siteAnalyses.kind, 'rescan'),
        gte(siteAnalyses.createdAt, startOfDay),
      ),
    );
  if ((rows[0]?.count ?? 0) >= RESCANS_PER_SITE_PER_DAY) {
    return {
      allowed: false,
      reason: 'rescan_daily_cap_reached',
      nextAvailable: getNextUtcMidnight(now),
    };
  }
  return { allowed: true };
}
