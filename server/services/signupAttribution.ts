import type { Request } from 'express';
import { and, asc, desc, eq, sql } from 'drizzle-orm';
import { db } from '../db';
import { appEvents } from '@shared/schemas/analytics';
import { pickUtm, type Utm } from '@shared/utm';
import { recordAccountHistory } from './accountHistory';
import { trackEvent, visitorIdFor } from './analyticsService';
import { visitorOf, type Visitor } from './visitor';

export type SignupMethod = 'password' | 'google' | 'wordpress';

export interface SignupInput extends Partial<Visitor> {
  userId: string;
  method: SignupMethod;
  /** A campaign the caller already knows. Skips the visit lookup. */
  utm?: Utm;
  /** The host of the request. A visit that came from there has no source. */
  host?: string;
}

export type CampaignLookup = (visitorId: string) => Promise<Utm | null>;

/** Where the visit began: the site before it, and our page. */
export interface FirstPage {
  source?: string;
  landing?: string;
}

export type FirstPageLookup = (visitorId: string) => Promise<FirstPage>;

/**
 * The campaign tags of the visitor's latest tagged event. Any beacon event
 * counts, not only page_view: every event carries the tags of the page it came
 * from. The visitor hash rotates every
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

/** From the oldest page view of the visitor. It finds only same-day visits, as above. */
export async function firstPageOfVisitor(visitorId: string): Promise<FirstPage> {
  const [row] = await db
    .select({
      path: sql<unknown>`${appEvents.eventData}->>'path'`,
      referrer: sql<unknown>`${appEvents.eventData}->>'referrer'`,
    })
    .from(appEvents)
    .where(and(eq(appEvents.sessionId, visitorId), eq(appEvents.eventType, 'page_view')))
    .orderBy(asc(appEvents.createdAt))
    .limit(1);
  const source = hostnameOf(row?.referrer);
  return {
    ...(source ? { source } : {}),
    ...(typeof row?.path === 'string' ? { landing: row.path } : {}),
  };
}

function hostnameOf(address: unknown): string | undefined {
  if (typeof address !== 'string' || !URL.canParse(address)) return undefined;
  return new URL(address).hostname || undefined;
}

const withoutWww = (hostname: string | undefined) => hostname?.replace(/^www\./, '');

/** A lookup that fails gives nothing: the sign-up is recorded without it. */
async function orNothing<T>(lookup: Promise<T>): Promise<T | null> {
  try {
    return await lookup;
  } catch (error) {
    console.error(
      'Signup attribution lookup failed:',
      error instanceof Error ? error.message : error,
    );
    return null;
  }
}

/**
 * Keep the sign-up in the history of the account. Then record a `signup` event
 * with the campaign that brought the visitor, for the per-channel signup count
 * (scripts/growth/channel-dashboard.ts). It never rejects: a signup must not
 * fail because of analytics.
 */
export async function recordSignup(
  input: SignupInput,
  lookup: CampaignLookup = latestCampaignForVisitor,
  track: typeof trackEvent = trackEvent,
  firstPage: FirstPageLookup = firstPageOfVisitor,
): Promise<void> {
  recordAccountHistory({ userId: input.userId, kind: 'signup', detail: input.method }).catch(
    () => {},
  );
  const visitorId = visitorIdFor(input.ipAddress, input.userAgent);
  const [utm, page] = await Promise.all([
    input.utm ?? (visitorId ? orNothing(lookup(visitorId)) : null),
    visitorId ? orNothing(firstPage(visitorId)) : null,
  ]);
  const ownHost = hostnameOf(`http://${input.host}`);
  const isOwn = withoutWww(page?.source) === withoutWww(ownHost);
  try {
    await track({
      userId: input.userId,
      eventType: 'signup',
      eventData: {
        method: input.method,
        ...(utm ? { utm } : {}),
        ...(page?.source && !isOwn ? { source: page.source } : {}),
        ...(page?.landing ? { landing: page.landing } : {}),
      },
      ipAddress: input.ipAddress,
      userAgent: input.userAgent,
      signals: input.signals,
    });
  } catch (error) {
    console.error('Signup event failed:', error instanceof Error ? error.message : error);
  }
}

export function signupRequest(req: Request): Visitor & Pick<SignupInput, 'host'> {
  return { ...visitorOf(req), host: req.headers.host };
}
