import { and, eq, gte, inArray, sql } from 'drizzle-orm';
import { db } from '../db';
import { appEvents } from '@shared/schemas/analytics';
import type { EventName } from '@shared/analyticsEvents';
import {
  HELP_FEEDBACK_EVENT,
  HELP_SEARCH_CLICK_EVENT,
  HELP_SEARCH_EVENT,
} from '@shared/helpEvents';
import { CLIENT_ERROR_EVENT, SERVER_ERROR_EVENT } from '@shared/clientErrors';
import { MCP_TOOL_EVENT } from '../mcp/trackTools';
import { dailyVisitorId, truncateIp } from './analyticsPrivacy';
import type { Origin } from '@shared/accountOrigins';
import { startedAt } from './accountInsights';
import { internalUserIds } from './internalAccounts';
import { inPeriod, type Period } from '../utils/analyticsPeriod';
import { classifyTraffic, type TrafficSignals } from './traffic';

export type TrackEventParams = {
  userId?: string;
  eventType: EventName;
  eventData?: Record<string, any>;
  /** Full client IP. Stored truncated; see ./analyticsPrivacy. */
  ipAddress?: string;
  userAgent?: string;
  /** What the request says about its sender (requestSignals). Only the label is stored. */
  signals?: TrafficSignals;
};

/**
 * Record a first-party analytics event. There is deliberately no session
 * parameter: a browser-stored identifier would make analytics need cookie
 * consent. Unique visitors come from a daily-rotating hash instead, stored in
 * the session_id column so existing unique-visitor queries keep working.
 */
export async function trackEvent(params: TrackEventParams): Promise<void> {
  const { userId, userAgent } = params;
  // Taken now: the visitor hash changes at midnight.
  const sessionId = visitorIdFor(params.ipAddress, userAgent);
  const internalAccount = userId ? (await internalUserIds()).includes(userId) : false;
  await db.insert(appEvents).values({
    userId,
    sessionId,
    eventType: params.eventType,
    eventData: params.eventData,
    ipAddress: truncateIp(params.ipAddress),
    // The length of the column. An agent chooses its own name.
    userAgent: userAgent?.slice(0, 500),
    traffic: classifyTraffic({ ...params.signals, userAgent, internalAccount }),
  });
}

/** The (user, event) pairs that are stored for sure. Only saves lookups: it is safe to lose. */
const sentOnce = new Set<string>();
const MAX_SENT_ONCE = 10_000;

/** Tests only. */
export function resetEventsSentOnce(): void {
  sentOnce.clear();
}

/**
 * Records the event only when the user has none of its type in app_events. That
 * table is the memory, so a restart sends nothing again. It is for routes that
 * the client polls: after the first call this process does no query.
 */
export async function trackEventOnce(params: TrackEventParams & { userId: string }): Promise<void> {
  const { userId, eventType } = params;
  const key = `${userId}:${eventType}`;
  if (sentOnce.has(key)) return;
  if (sentOnce.size >= MAX_SENT_ONCE) sentOnce.clear();
  // Before the first await: a second request at the same time stops above.
  sentOnce.add(key);
  try {
    const stored = await db
      .select({ id: appEvents.id })
      .from(appEvents)
      .where(and(eq(appEvents.userId, userId), eq(appEvents.eventType, eventType)))
      .limit(1);
    if (stored.length === 0) await trackEvent(params);
  } catch (err) {
    sentOnce.delete(key);
    throw err;
  }
}

/**
 * Today's visitor hash for an IP and user agent, as stored in app_events.session_id.
 * getClientIp returns 'unknown' for loopback traffic (health checks, the MCP
 * server calling /api/v1). Only a real address counts as a visitor, or all of
 * that traffic would pose as one extra visitor a day.
 */
export function visitorIdFor(ipAddress?: string, userAgent?: string): string | null {
  return truncateIp(ipAddress) ? dailyVisitorId(ipAddress, userAgent) : null;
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

export interface ErrorInsight {
  source: 'browser' | 'server';
  /** A browser that software controls. A server error is never one: the fault is ours. */
  automated: boolean;
  kind: string;
  message: string;
  /** Times it was reported in the window. */
  count: number;
  /** Distinct visitors (daily visitor ids) who hit it. */
  visitors: number;
  /** One page it happened on, or the method and the route of the server. */
  path: string;
  /** One stack trace, for the first look. */
  stack: string | null;
  firstSeenAt: string;
  lastSeenAt: string;
  /** The release that had it first in the window. */
  version: string | null;
}

/** Each of the two lists has its own limit, so bots cannot push out the errors of people. */
const MAX_ERROR_TYPES = 50;

/** The errors of browsers and of the server by type, most frequent first (Admin > Analytics). */
export async function getErrorInsights(period: Period): Promise<ErrorInsight[]> {
  const { eventType, eventData, createdAt, sessionId, traffic } = appEvents;
  const isBot = sql`(${eventType} = 'client_error' and ${traffic} is not distinct from 'bot')`;
  const count = sql<number>`count(*)::int`;
  const list = (automated: boolean) =>
    db
      .select({
        source: sql<
          ErrorInsight['source']
        >`case when ${eventType} = 'server_error' then 'server' else 'browser' end`,
        automated: sql<boolean>`${isBot}`,
        kind: sql<string>`coalesce(min(${eventData}->>'kind'), 'server')`,
        message: sql<string>`min(${eventData}->>'message')`,
        count,
        visitors: sql<number>`count(distinct ${sessionId})::int`,
        path: sql<string>`min(coalesce(${eventData}->>'path', concat_ws(' ', ${eventData}->>'method', ${eventData}->>'route')))`,
        stack: sql<string | null>`min(${eventData}->>'stack')`,
        firstSeenAt: sql<string>`min(${createdAt})`,
        lastSeenAt: sql<string>`max(${createdAt})`,
        version: sql<string | null>`(array_agg(${eventData}->>'version' order by ${createdAt}))[1]`,
      })
      .from(appEvents)
      .where(
        and(
          inArray(eventType, [CLIENT_ERROR_EVENT, SERVER_ERROR_EVENT]),
          inPeriod(sql`${createdAt}`, period),
          automated ? isBot : sql`not ${isBot}`,
        ),
      )
      .groupBy(
        eventType,
        isBot,
        // A row from before the types has only its kind and its message.
        sql`coalesce(${eventData}->>'fingerprint', concat(${eventData}->>'kind', '|', ${eventData}->>'message'))`,
      )
      .orderBy(sql`${count} desc`)
      .limit(MAX_ERROR_TYPES);
  return (await Promise.all([list(false), list(true)])).flat();
}

export interface McpToolInsight {
  tool: string;
  calls: number;
  /** Calls that gave the agent an error. */
  errors: number;
  accounts: number;
  medianMs: number;
}

/** The tools that agents called over MCP, most calls first. Our own accounts do not count. */
export async function getMcpToolInsights(
  period: Period,
  origin: Origin | null = null,
): Promise<McpToolInsight[]> {
  const isFrom = await startedAt(origin);
  const tool = sql<string>`${appEvents.eventData}->>'tool'`;
  const calls = sql<number>`count(*)::int`;
  const ms = sql`(${appEvents.eventData}->>'ms')::numeric`;
  return db
    .select({
      tool,
      calls,
      errors: sql<number>`count(*) filter (where ${appEvents.eventData}->>'ok' = 'false')::int`,
      accounts: sql<number>`count(distinct ${appEvents.userId})::int`,
      medianMs: sql<number>`round(percentile_cont(0.5) within group (order by ${ms}))::int`,
    })
    .from(appEvents)
    .where(
      and(
        eq(appEvents.eventType, MCP_TOOL_EVENT),
        inPeriod(sql`${appEvents.createdAt}`, period),
        sql`${appEvents.traffic} is distinct from 'internal'`,
        isFrom(sql`${appEvents.userId}`),
      ),
    )
    .groupBy(tool)
    .orderBy(sql`${calls} desc`, tool);
}
