import { and, eq, gte, inArray, or, sql } from 'drizzle-orm';
import { appEvents } from '@shared/schemas/analytics';
import { CLIENT_ERROR_EVENT, SERVER_ERROR_EVENT } from '@shared/clientErrors';
import { db } from '../db';

/** A type that did not appear for so many days is new again. */
export const NEW_AGAIN_DAYS = 7;

/**
 * True when the type is in the table from the last 7 days. A browser error of
 * a bot does not count: the first person who has it is news.
 */
export async function isKnownErrorType(fingerprint: string): Promise<boolean> {
  const since = new Date(Date.now() - NEW_AGAIN_DAYS * 24 * 60 * 60 * 1000);
  const rows = await db
    .select({ id: appEvents.id })
    .from(appEvents)
    .where(
      and(
        inArray(appEvents.eventType, [CLIENT_ERROR_EVENT, SERVER_ERROR_EVENT]),
        gte(appEvents.createdAt, since),
        eq(sql`${appEvents.eventData}->>'fingerprint'`, fingerprint),
        or(
          eq(appEvents.eventType, SERVER_ERROR_EVENT),
          sql`${appEvents.traffic} is distinct from 'bot'`,
        ),
      ),
    )
    .limit(1);
  return rows.length > 0;
}
