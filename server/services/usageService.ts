import { db } from '../db';
import { analysisReports } from '@shared/schemas/reports';
import { apiUsageLog } from '@shared/schemas/api';
import { sql, and, eq, gte, lt, isNull, desc } from 'drizzle-orm';
import { getPlanLimits, getDomainLimits, type PlanName } from '@shared/plans';
import { siteAnalyses } from '@shared/schemas/domains';
import { findVerifiedDomainForUrl } from './domainService';
import { storage } from '../storage';
import { getAnniversaryMonthBounds, getCalendarMonthBounds } from './billingWindow';
import { decideFreeScanQuota, getNextUtcMidnight } from './scanQuota';

const WHITELISTED_IPS: Set<string> = new Set(
  process.env.USAGE_WHITELISTED_IPS
    ? process.env.USAGE_WHITELISTED_IPS.split(',')
        .map((ip) => ip.trim())
        .filter(Boolean)
    : [],
);

export interface UsageInfo {
  used: number;
  limit: number | null;
  remaining: number | null;
  isUnlimited: boolean;
}

export interface ReportAndApiUsage {
  reports: UsageInfo;
  apiCredits: UsageInfo;
  dailyReports?: UsageInfo;
  welcomeCreditsRemaining?: number;
  nextResetAt?: string;
  plan: string;
}

export interface OverLimitInfo {
  overLimit: boolean;
  usage: { used: number; limit: number | null };
  /** Why the user is blocked (only set when overLimit = true). */
  reason?: 'daily_exhausted' | 'monthly_exhausted';
  /** When the block lifts (ISO timestamp, only set for daily_exhausted). */
  resetAt?: string;
  /** Which bucket will be consumed if allowed (only set when overLimit = false). */
  bucket?: 'daily' | 'welcome' | 'monthly';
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

export function isWhitelistedIp(ip: string): boolean {
  return WHITELISTED_IPS.has(ip);
}

/**
 * Resolve effective plan for a user. Admin role → internal plan.
 * Whitelisted IP → internal plan.
 */
export function resolveEffectivePlan(
  userPlan?: string | null,
  userRole?: string,
  clientIp?: string,
): PlanName {
  if (userRole === 'admin') return 'internal';
  if (clientIp && isWhitelistedIp(clientIp)) return 'internal';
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
 * Count analysis reports created this month for a user/session.
 */
async function countMonthlyReports(userId?: string, sessionId?: string): Promise<number> {
  if (!userId && !sessionId) return 0;

  const { start, end } = await resolveMonthBounds(userId);
  const conditions = [];

  if (userId) {
    conditions.push(eq(analysisReports.userId, userId));
  } else if (sessionId) {
    conditions.push(eq(analysisReports.sessionId, sessionId));
  }

  conditions.push(gte(analysisReports.createdAt, start));
  conditions.push(lt(analysisReports.createdAt, end));

  const result = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(analysisReports)
    .where(and(...conditions));

  return result[0]?.count ?? 0;
}

/**
 * Count analysis reports created by this user within today's UTC window
 * [today 00:00 UTC, tomorrow 00:00 UTC).
 *
 * Anonymous users are not daily-throttled — only registered users pass userId.
 */
async function countTodayReports(userId: string): Promise<number> {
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
        gte(analysisReports.createdAt, startOfDay),
        lt(analysisReports.createdAt, endOfDay),
      ),
    );

  return result[0]?.count ?? 0;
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
  return result[0]?.count ?? 0;
}

/**
 * Get daily report usage for a user. Only meaningful for plans with
 * `reportsPerDay !== null` (currently only `free`).
 */
export async function getDailyReportUsage(plan: string, userId: string): Promise<UsageInfo> {
  const limits = getPlanLimits(plan);
  if (limits.reportsPerDay === null) {
    return buildUsageInfo(0, null); // not daily-throttled
  }
  const used = await countTodayReports(userId);
  return buildUsageInfo(used, limits.reportsPerDay);
}

/**
 * Count API v1 /analyze calls this month for a user.
 */
async function countMonthlyApiCredits(userId: string): Promise<number> {
  const { start, end } = await resolveMonthBounds(userId);

  const result = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(apiUsageLog)
    .where(
      and(
        eq(apiUsageLog.userId, userId),
        eq(apiUsageLog.endpoint, '/analyze'),
        eq(apiUsageLog.method, 'POST'),
        gte(apiUsageLog.createdAt, start),
        lt(apiUsageLog.createdAt, end),
      ),
    );

  return result[0]?.count ?? 0;
}

/**
 * Get report usage for web UI (monthly reports).
 *
 * Includes the user's effective monthly scan limit:
 *  - Per-user override from `monthly_scan_limit` when set (-1 = unlimited)
 *  - Otherwise the plan default (`reportsPerMonth`)
 */
export async function getMonthlyReportUsage(
  plan: string,
  userId?: string,
  sessionId?: string,
): Promise<UsageInfo> {
  const limits = getPlanLimits(plan);
  const used = await countMonthlyReports(userId, sessionId);

  let effectiveLimit: number | null = limits.reportsPerMonth;

  if (userId) {
    const userLimit = await storage.getUserMonthlyScanLimit(userId);
    if (userLimit === -1) {
      effectiveLimit = null; // unlimited override
    } else if (userLimit !== null && userLimit !== undefined) {
      effectiveLimit = userLimit;
    }
  }

  return buildUsageInfo(used, effectiveLimit);
}

/**
 * Get API credit usage for API v1.
 */
export async function getMonthlyApiCreditUsage(plan: string, userId: string): Promise<UsageInfo> {
  const limits = getPlanLimits(plan);
  const used = await countMonthlyApiCredits(userId);
  return buildUsageInfo(used, limits.apiCreditsPerMonth);
}

/**
 * Get combined usage info (reports + API credits).
 */
export async function getFullUsage(
  plan: string,
  userId?: string,
  sessionId?: string,
): Promise<ReportAndApiUsage> {
  const limits = getPlanLimits(plan);

  const reportCount = await countMonthlyReports(userId, sessionId);
  const apiCreditCount = userId ? await countMonthlyApiCredits(userId) : 0;

  const base: ReportAndApiUsage = {
    reports: buildUsageInfo(reportCount, limits.reportsPerMonth),
    apiCredits: buildUsageInfo(apiCreditCount, limits.apiCreditsPerMonth),
    plan,
  };

  // Daily-throttled plans (currently only free + logged in) get extra fields.
  if (limits.reportsPerDay !== null && userId) {
    const dailyUsage = await getDailyReportUsage(plan, userId);
    const welcomeBalance = await storage.getUserBonusCreditBalance(userId);
    base.dailyReports = dailyUsage;
    base.welcomeCreditsRemaining = Math.max(0, welcomeBalance);
    base.nextResetAt = getNextUtcMidnight().toISOString();
  }

  return base;
}

/**
 * Check if the user is over their REPORT limit (web UI).
 * For FREE plan logged-in users: routes through daily + welcome quota logic.
 * Also respects per-user monthly_scan_limit override (-1 = unlimited).
 */
export async function isReportOverLimit(
  plan: string,
  userId?: string,
  sessionId?: string,
): Promise<OverLimitInfo> {
  const limits = getPlanLimits(plan);

  // Per-user override always wins, regardless of plan defaults.
  if (userId) {
    const userLimit = await storage.getUserMonthlyScanLimit(userId);
    if (userLimit === -1) {
      return {
        overLimit: false,
        usage: { used: 0, limit: null },
        bucket: 'monthly',
      };
    }
    if (userLimit !== null && userLimit !== undefined) {
      // User has an explicit monthly override — fall back to legacy monthly logic.
      const usage = await getMonthlyReportUsage(plan, userId, sessionId);
      if (usage.used < usage.limit!) {
        return {
          overLimit: false,
          usage: { used: usage.used, limit: usage.limit },
          bucket: 'monthly',
        };
      }
      return {
        overLimit: true,
        usage: { used: usage.used, limit: usage.limit },
        reason: 'monthly_exhausted',
      };
    }
  }

  // Daily-throttled plans (currently only `free` with a logged-in user).
  if (limits.reportsPerDay !== null && userId) {
    const dailyUsage = await getDailyReportUsage(plan, userId);
    const welcomeBalance = await storage.getUserBonusCreditBalance(userId);
    const resetAt = getNextUtcMidnight();

    const decision = decideFreeScanQuota({
      dailyUsed: dailyUsage.used,
      dailyLimit: dailyUsage.limit!,
      welcomeBalance,
      resetAt,
    });

    if (decision.allowed) {
      return {
        overLimit: false,
        usage: { used: dailyUsage.used, limit: dailyUsage.limit },
        bucket: decision.bucket,
      };
    }

    return {
      overLimit: true,
      usage: { used: dailyUsage.used, limit: dailyUsage.limit },
      reason: 'daily_exhausted',
      resetAt: decision.resetAt.toISOString(),
    };
  }

  // Legacy monthly path (anonymous users, paid plans, free without daily limit).
  const usage = await getMonthlyReportUsage(plan, userId, sessionId);
  if (usage.isUnlimited) {
    return {
      overLimit: false,
      usage: { used: usage.used, limit: null },
      bucket: 'monthly',
    };
  }

  if (usage.used < usage.limit!) {
    return {
      overLimit: false,
      usage: { used: usage.used, limit: usage.limit },
      bucket: 'monthly',
    };
  }

  return {
    overLimit: true,
    usage: { used: usage.used, limit: usage.limit },
    reason: 'monthly_exhausted',
  };
}

/**
 * Check if the user is over their API CREDIT limit (API v1).
 * For users with 0 monthly API credits (free/starter), checks one-time trial credits.
 */
export async function isApiCreditOverLimit(plan: string, userId: string): Promise<OverLimitInfo> {
  const usage = await getMonthlyApiCreditUsage(plan, userId);
  if (usage.isUnlimited) {
    return { overLimit: false, usage: { used: usage.used, limit: null } };
  }

  // If user has monthly API credits, use standard check
  if (usage.limit! > 0) {
    return {
      overLimit: usage.used >= usage.limit!,
      usage: { used: usage.used, limit: usage.limit },
    };
  }

  // No monthly credits — check one-time trial credits (trialApiCredits tracks remaining balance)
  const user = await storage.getUser(userId);
  const trialRemaining = user?.trialApiCredits ?? 0;
  const trialTotal = 10; // initial grant
  return {
    overLimit: trialRemaining <= 0,
    usage: { used: trialTotal - trialRemaining, limit: trialTotal },
  };
}

/**
 * Atomically deduct one trial API credit from a user (for free/starter plans with no monthly credits).
 * Uses a single UPDATE with WHERE guard to prevent race conditions.
 * Returns true if a credit was deducted, false if none remaining.
 */
export async function deductTrialApiCredit(userId: string): Promise<boolean> {
  const result = await db.execute(
    sql`UPDATE users SET trial_api_credits = trial_api_credits - 1, updated_at = NOW() WHERE id = ${userId} AND trial_api_credits > 0`,
  );
  return (result as any).rowCount > 0;
}

// ── Backward-compatible wrappers ──────────────────────────────────────────

/**
 * @deprecated Use getMonthlyReportUsage() with explicit plan instead.
 * Kept for backward compatibility during migration.
 */
export async function getMonthlyUsage(userId?: string, sessionId?: string): Promise<UsageInfo> {
  return getMonthlyReportUsage('free', userId, sessionId);
}

/**
 * @deprecated Use isReportOverLimit() with explicit plan instead.
 * Kept for backward compatibility during migration.
 */
export async function isOverLimit(
  userId?: string,
  sessionId?: string,
  userRole?: string,
  clientIp?: string,
): Promise<OverLimitInfo> {
  const plan = resolveEffectivePlan(undefined, userRole, clientIp);
  return isReportOverLimit(plan, userId, sessionId);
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

export type CanScanUrlReason = 'within_registered_domain' | 'one_off_allowed' | 'one_off_exhausted';

export interface CanScanUrlResult {
  allowed: boolean;
  reason: CanScanUrlReason;
  remainingOneOff?: number;
  domainId?: string;
}

export async function canScanUrl(input: CanScanUrlInput): Promise<CanScanUrlResult> {
  const domain = await findVerifiedDomainForUrl(input.userId, input.url);
  if (domain) {
    return {
      allowed: true,
      reason: 'within_registered_domain',
      domainId: domain.id,
    };
  }

  const limits = getDomainLimits(input.plan);
  if (limits.oneOffScansPerMonth === null) {
    return { allowed: true, reason: 'one_off_allowed' };
  }

  const { start, end } = await resolveMonthBounds(input.userId);
  const rows = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(analysisReports)
    .where(
      and(
        eq(analysisReports.userId, input.userId),
        isNull(analysisReports.domainId),
        gte(analysisReports.createdAt, start),
        lt(analysisReports.createdAt, end),
      ),
    );
  const used = rows[0]?.count ?? 0;
  const remaining = limits.oneOffScansPerMonth - used;

  if (remaining <= 0) {
    return { allowed: false, reason: 'one_off_exhausted', remainingOneOff: 0 };
  }
  return { allowed: true, reason: 'one_off_allowed', remainingOneOff: remaining };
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

  if (limits.siteAnalysesPerMonth === 'weekly') {
    const rows = await db
      .select({ createdAt: siteAnalyses.createdAt })
      .from(siteAnalyses)
      .where(eq(siteAnalyses.domainId, input.domainId))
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

  const { start, end } = await resolveMonthBounds(input.userId);
  const rows = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(siteAnalyses)
    .where(
      and(
        eq(siteAnalyses.userId, input.userId),
        gte(siteAnalyses.createdAt, start),
        lt(siteAnalyses.createdAt, end),
      ),
    );
  const count = rows[0]?.count ?? 0;
  if (count >= (limits.siteAnalysesPerMonth as number)) {
    return { allowed: false, reason: 'monthly_cap_reached' };
  }
  return { allowed: true };
}
