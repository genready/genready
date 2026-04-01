import { db } from '../db';
import { appEvents } from '@shared/schemas/analytics';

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
