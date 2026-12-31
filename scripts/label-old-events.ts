/**
 * Gives the browser events and errors of the last 90 days the label that new
 * ones get (server/services/traffic.ts). Only rows without a label change.
 *
 *   S="npx tsx --env-file=.env scripts/label-old-events.ts"
 *   $S            prints the count for each label and writes nothing
 *   $S --write    writes the labels
 *
 * The way back: UPDATE app_events SET traffic = NULL WHERE created_at < <the deploy>.
 */
import { realpathSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { and, asc, gt, gte, inArray, isNull } from 'drizzle-orm';
import { BROWSER_EVENTS } from '@shared/analyticsEvents';
import { CLIENT_ERROR_EVENT } from '@shared/clientErrors';
import { appEvents } from '@shared/schemas/analytics';
import type { Traffic } from '../server/services/traffic';

const DAYS = 90;
const READ = 5000;
const WRITE = 500;
/** What the browser sent before the catalog of events. */
const OLD_EVENTS = ['scan_started', 'pricing_viewed', 'signup_completed'];

type Counts = Record<Traffic, number>;

export async function labelOldEvents({ write }: { write: boolean }): Promise<Counts> {
  // Loaded here, so that an import of this file does not open a database.
  const { db } = await import('../server/db');
  const { internalUserIds } = await import('../server/services/internalAccounts');
  const { classifyTraffic } = await import('../server/services/traffic');

  const internal = new Set(await internalUserIds());
  const since = new Date(Date.now() - DAYS * 24 * 60 * 60 * 1000);
  const types = [...Object.keys(BROWSER_EVENTS), ...OLD_EVENTS, 'signup', CLIENT_ERROR_EVENT];
  const counts: Counts = { person: 0, agent: 0, bot: 0, internal: 0 };

  for (let last = 0; ;) {
    const rows = await db
      .select({ id: appEvents.id, userId: appEvents.userId, userAgent: appEvents.userAgent })
      .from(appEvents)
      .where(
        and(
          gt(appEvents.id, last),
          isNull(appEvents.traffic),
          inArray(appEvents.eventType, types),
          gte(appEvents.createdAt, since),
        ),
      )
      .orderBy(asc(appEvents.id))
      .limit(READ);
    if (rows.length === 0) return counts;
    last = rows[rows.length - 1].id;

    const ids: Record<Traffic, number[]> = { person: [], agent: [], bot: [], internal: [] };
    for (const { id, userId, userAgent } of rows) {
      const label = classifyTraffic({
        userAgent: userAgent ?? undefined,
        internalAccount: userId !== null && internal.has(userId),
      });
      ids[label].push(id);
      counts[label] += 1;
    }
    if (!write) continue;
    for (const [traffic, list] of Object.entries(ids)) {
      for (let i = 0; i < list.length; i += WRITE) {
        await db
          .update(appEvents)
          .set({ traffic })
          .where(and(inArray(appEvents.id, list.slice(i, i + WRITE)), isNull(appEvents.traffic)));
      }
    }
  }
}

async function main(): Promise<void> {
  const write = process.argv.includes('--write');
  if (!process.env.INTERNAL_ACCOUNTS) {
    console.log('INTERNAL_ACCOUNTS is empty: only admins and the plan "internal" are our own.');
  }
  console.table(await labelOldEvents({ write }));
  console.log(write ? 'The labels are written.' : 'Nothing is written. Use --write to write them.');
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  main()
    .then(() => process.exit(0))
    .catch((err) => {
      console.error('Failed:', (err as Error)?.name);
      process.exit(1);
    });
}
