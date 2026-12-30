import type { Request } from 'express';
import { and, desc, eq, sql } from 'drizzle-orm';
import { db } from '../db';
import { appEvents } from '@shared/schemas/analytics';
import { pickUtm, type Utm } from '@shared/utm';
import { trackEvent, visitorIdFor } from './analyticsService';
import { requestSignals, type TrafficSignals } from './traffic';
import { getClientIp } from '../middleware/securityMiddleware';

export type SignupMethod = 'password' | 'google' | 'wordpress';

export interface SignupInput {
  userId: string;
  method: SignupMethod;
  /** Full client IP of the signup request. Not stored in full; see trackEvent. */
  ipAddress?: string;
  userAgent?: string;
  signals?: TrafficSignals;
  /** A campaign the caller already knows. Skips the visit lookup. */
  utm?: Utm;
}

export type CampaignLookup = (visitorId: string) => Promise<Utm | null>;

/**
 * The campaign tags of the visitor's latest tagged event. Any beacon event
 * counts, not only page_view: only 4 pages send page_view, while every event
 * carries the tags of the page it came from. The visitor hash rotates every
 * UTC day (and on a server restart), so this finds only same-day visits.
 */
export async function latestCampaignForVisitor(visitorId: string): Promise<Utm | null> {
  const [row] = await db
    .select({ utm: sql<unknown>`${appEvents.eventData}->'utm'` })
    .from(appEvents)
    .where(and(eq(appEvents.sessionId, visitorId), sql`${appEvents.eventData}->'utm' IS NOT NULL`))
    .orderBy(desc(appEvents.createdAt))
    .limit(1);
  const utm = row ? pickUtm(row.utm) : {};
  return Object.keys(utm).length ? utm : null;
}

/**
 * Record a `signup` event with the campaign that brought the visitor, for the
 * per-channel signup count (scripts/growth/channel-dashboard.ts). It never
 * rejects: a signup must not fail because of analytics.
 */
export async function recordSignup(
  input: SignupInput,
  lookup: CampaignLookup = latestCampaignForVisitor,
  track: typeof trackEvent = trackEvent,
): Promise<void> {
  let utm: Utm | null = input.utm ?? null;
  if (!utm) {
    const visitorId = visitorIdFor(input.ipAddress, input.userAgent);
    if (visitorId) {
      utm = await lookup(visitorId).catch((error: unknown) => {
        console.error(
          'Signup attribution lookup failed:',
          error instanceof Error ? error.message : error,
        );
        return null;
      });
    }
  }
  try {
    await track({
      userId: input.userId,
      eventType: 'signup',
      eventData: { method: input.method, ...(utm ? { utm } : {}) },
      ipAddress: input.ipAddress,
      userAgent: input.userAgent,
      signals: input.signals,
    });
  } catch (error) {
    console.error('Signup event failed:', error instanceof Error ? error.message : error);
  }
}

/**
 * The visitor address and user agent of a signup request, read exactly as
 * POST /api/events reads them. A different reading would give a different
 * visitor hash, and the signup would never match the visit.
 */
export function signupRequest(
  req: Request,
): Pick<SignupInput, 'ipAddress' | 'userAgent' | 'signals'> {
  const userAgent = req.headers['user-agent'];
  return {
    ipAddress: getClientIp(req),
    userAgent: Array.isArray(userAgent) ? userAgent[0] : userAgent,
    signals: requestSignals(req),
  };
}
