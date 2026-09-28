import { and, eq, gte, sql } from 'drizzle-orm';
import { db } from '../db';
import { appEvents } from '@shared/schemas/analytics';
import { HELP_FEEDBACK_EVENT, HELP_SEARCH_EVENT } from '@shared/helpEvents';

export type TrackEventParams = {
  userId?: string;
  sessionId?: string;
  eventType: string;
  eventData?: Record<string, any>;
  ipAddress?: string;
  userAgent?: string;
};

export function trackEvent(params: TrackEventParams): Promise<void> {
  return db
    .insert(appEvents)
    .values({
      userId: params.userId,
      sessionId: params.sessionId,
      eventType: params.eventType,
      eventData: params.eventData,
      ipAddress: params.ipAddress,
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
 * articles nobody has written yet.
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

  const [searches, feedback] = await Promise.all([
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
      .limit(50),
    db
      .select({ slug, helpful, notHelpful })
      .from(appEvents)
      .where(and(eq(appEvents.eventType, HELP_FEEDBACK_EVENT), gte(appEvents.createdAt, since)))
      .groupBy(slug)
      .orderBy(sql`${notHelpful} desc`, sql`${helpful} desc`)
      .limit(100),
  ]);

  return { searches, feedback };
}
