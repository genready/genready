import { and, eq, gte, sql } from 'drizzle-orm';
import { db } from '../db';
import { appEvents } from '@shared/schemas/analytics';
import {
  HELP_FEEDBACK_EVENT,
  HELP_SEARCH_CLICK_EVENT,
  HELP_SEARCH_EVENT,
} from '@shared/helpEvents';
import { CLIENT_ERROR_EVENT } from '@shared/clientErrors';
import { dailyVisitorId, truncateIp } from './analyticsPrivacy';

export type TrackEventParams = {
  userId?: string;
  eventType: string;
  eventData?: Record<string, any>;
  /** Full client IP. Stored truncated; see ./analyticsPrivacy. */
  ipAddress?: string;
  userAgent?: string;
};

/**
 * Record a first-party analytics event. There is deliberately no session
 * parameter: a browser-stored identifier would make analytics need cookie
 * consent. Unique visitors come from a daily-rotating hash instead, stored in
 * the session_id column so existing unique-visitor queries keep working.
 */
export function trackEvent(params: TrackEventParams): Promise<void> {
  // getClientIp returns 'unknown' for loopback traffic (health checks, the MCP
  // server calling /api/v1). Only a real address counts as a visitor, or all of
  // that traffic would pose as one extra visitor a day.
  const ipAddress = truncateIp(params.ipAddress);
  return db
    .insert(appEvents)
    .values({
      userId: params.userId,
      sessionId: ipAddress ? dailyVisitorId(params.ipAddress, params.userAgent) : null,
      eventType: params.eventType,
      eventData: params.eventData,
      ipAddress,
      userAgent: params.userAgent,
    })
    .then(() => undefined);
}

export function extractUtmParams(query: Record<string, any>) {
  const keys = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term'] as const;
  const utm: Record<string, string> = {};

  for (const key of keys) {
    const value = query?.[key];
    if (typeof value === 'string' && value.trim()) {
      utm[key] = value.trim();
    }
  }

  return utm;
}

export interface HelpSearchInsight {
  query: string;
  searches: number;
  zeroResults: number;
  /** Result clicks recorded for this query. 0 with results found = unanswered. */
  clicks: number;
  lastSearchedAt: string;
}

export interface HelpFeedbackInsight {
  slug: string;
  helpful: number;
  notHelpful: number;
}

/**
 * Help center searches and article votes over the last `days` days, for the
 * admin insights card. Zero-result searches sort first: they are the list of
 * articles nobody has written yet. Each search carries its click count, so a
 * query that found articles but was never clicked shows up too.
 */
export async function getHelpInsights(
  days: number,
): Promise<{ searches: HelpSearchInsight[]; feedback: HelpFeedbackInsight[] }> {
  const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000);
  const query = sql<string>`${appEvents.eventData}->>'query'`;
  const zeroResults = sql<number>`count(*) filter (where (${appEvents.eventData}->>'results')::int = 0)::int`;
  const searchCount = sql<number>`count(*)::int`;
  const slug = sql<string>`${appEvents.eventData}->>'slug'`;
  const helpful = sql<number>`count(*) filter (where ${appEvents.eventData}->>'helpful' = 'true')::int`;
  const notHelpful = sql<number>`count(*) filter (where ${appEvents.eventData}->>'helpful' = 'false')::int`;

  const clickCount = sql<number>`count(*)::int`;

  const [searchRows, clickRows, feedback] = await Promise.all([
    db
      .select({
        query,
        searches: searchCount,
        zeroResults,
        lastSearchedAt: sql<string>`max(${appEvents.createdAt})`,
      })
      .from(appEvents)
      .where(and(eq(appEvents.eventType, HELP_SEARCH_EVENT), gte(appEvents.createdAt, since)))
      .groupBy(query)
      .orderBy(sql`${zeroResults} desc`, sql`${searchCount} desc`)
      // Deeper than the card shows: searches that found articles sort below
      // every zero-result one, and the "never clicked" list is drawn from them.
      .limit(200),
    db
      .select({ query, clicks: clickCount })
      .from(appEvents)
      .where(and(eq(appEvents.eventType, HELP_SEARCH_CLICK_EVENT), gte(appEvents.createdAt, since)))
      .groupBy(query)
      .limit(1000),
    db
      .select({ slug, helpful, notHelpful })
      .from(appEvents)
      .where(and(eq(appEvents.eventType, HELP_FEEDBACK_EVENT), gte(appEvents.createdAt, since)))
      .groupBy(slug)
      .orderBy(sql`${notHelpful} desc`, sql`${helpful} desc`)
      .limit(100),
  ]);

  const clicksByQuery = new Map(clickRows.map((row) => [row.query, row.clicks]));
  const searches = searchRows.map((row) => ({ ...row, clicks: clicksByQuery.get(row.query) ?? 0 }));

  return { searches, feedback };
}

export interface ClientErrorInsight {
  kind: string;
  message: string;
  /** Times it was reported in the window. */
  count: number;
  /** Distinct visitors (daily visitor ids) who hit it. */
  visitors: number;
  /** One page it happened on. */
  path: string;
  /** One stack trace, for the first look. */
  stack: string | null;
  lastSeenAt: string;
}

/** Browser errors grouped by message, most frequent first (Admin > Analytics). */
export async function getClientErrorInsights(days: number): Promise<ClientErrorInsight[]> {
  const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000);
  const kind = sql<string>`${appEvents.eventData}->>'kind'`;
  const message = sql<string>`${appEvents.eventData}->>'message'`;
  const count = sql<number>`count(*)::int`;
  return db
    .select({
      kind,
      message,
      count,
      visitors: sql<number>`count(distinct ${appEvents.sessionId})::int`,
      path: sql<string>`min(${appEvents.eventData}->>'path')`,
      stack: sql<string | null>`min(${appEvents.eventData}->>'stack')`,
      lastSeenAt: sql<string>`max(${appEvents.createdAt})`,
    })
    .from(appEvents)
    .where(and(eq(appEvents.eventType, CLIENT_ERROR_EVENT), gte(appEvents.createdAt, since)))
    .groupBy(kind, message)
    .orderBy(sql`${count} desc`)
    .limit(50);
}
