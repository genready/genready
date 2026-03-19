import { db } from '../db';
import { analysisReports } from '@shared/schemas/reports';
import { sql, and, eq, gte, lt, or } from 'drizzle-orm';

const FREE_MONTHLY_LIMIT = 10;
const WHITELISTED_IPS = ['62.182.112.158'];

export interface UsageInfo {
  used: number;
  limit: number;
  remaining: number;
  isUnlimited: boolean;
}

export interface OverLimitInfo {
  overLimit: boolean;
  usage: { used: number; limit: number };
}

function getMonthBounds(): { start: Date; end: Date } {
  const now = new Date();
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
  return { start, end };
}

export function isWhitelistedIp(ip: string): boolean {
  return WHITELISTED_IPS.includes(ip);
}

export async function getMonthlyUsage(userId?: string, sessionId?: string): Promise<UsageInfo> {
  if (!userId && !sessionId) {
    return {
      used: 0,
      limit: FREE_MONTHLY_LIMIT,
      remaining: FREE_MONTHLY_LIMIT,
      isUnlimited: false,
    };
  }

  const { start, end } = getMonthBounds();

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

  const used = result[0]?.count ?? 0;

  return {
    used,
    limit: FREE_MONTHLY_LIMIT,
    remaining: Math.max(0, FREE_MONTHLY_LIMIT - used),
    isUnlimited: false,
  };
}

export async function isOverLimit(
  userId?: string,
  sessionId?: string,
  userRole?: string,
  clientIp?: string,
): Promise<OverLimitInfo> {
  // Admin users bypass all limits
  if (userRole === 'admin') {
    return { overLimit: false, usage: { used: 0, limit: Infinity } };
  }

  // Whitelisted IPs bypass all limits
  if (clientIp && isWhitelistedIp(clientIp)) {
    return { overLimit: false, usage: { used: 0, limit: Infinity } };
  }

  const usage = await getMonthlyUsage(userId, sessionId);
  return {
    overLimit: usage.used >= usage.limit,
    usage: { used: usage.used, limit: usage.limit },
  };
}

export function getMonthPeriod(): { periodStart: string; periodEnd: string } {
  const { start, end } = getMonthBounds();
  // end is first day of next month, so subtract 1 day for display
  const lastDay = new Date(end.getTime() - 86400000);
  return {
    periodStart: start.toISOString().split('T')[0],
    periodEnd: lastDay.toISOString().split('T')[0],
  };
}
