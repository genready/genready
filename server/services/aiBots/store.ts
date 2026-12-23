/**
 * The writes of the Cloudflare sync: day rows, the state of the link and the robots.txt check.
 *
 * A write to a link names the zone row it was read with. A disconnect or a move to another
 * zone while Cloudflare answers then makes the write do nothing.
 */
import { createHash } from 'node:crypto';
import { and, eq, isNull, ne, or } from 'drizzle-orm';
import { db } from '../../db';
import {
  aiBotDaily,
  aiBotPageDaily,
  aiBotSites,
  cloudflareDomainLinks,
} from '@shared/schemas/aiBots';
import { domains } from '@shared/schemas/domains';
import { SOURCE, ZONE_MISSING } from './connections';
import type { DayResult } from './loadDay';

const PATH_LENGTH = 2048;
const INSERT_CHUNK = 500;

/**
 * The path as the table can hold it: no NUL byte (Postgres refuses it) and at most 2,048
 * characters. The hash is of the full path, so two long paths stay two pages.
 */
export function storedPath(path: string): { path: string; hash: string } {
  return {
    path: path.replaceAll('\u0000', '').slice(0, PATH_LENGTH),
    hash: createHash('sha256').update(path).digest('hex'),
  };
}

const sameLink = (domainId: string, zoneRowId: string) =>
  and(eq(cloudflareDomainLinks.domainId, domainId), eq(cloudflareDomainLinks.zoneRowId, zoneRowId));

/** How far the link is after this day. A first load sets both, with its last day. */
export interface DayProgress {
  lastSyncedDay?: string;
  historyLoadedAt?: Date;
}

/**
 * Replaces the Cloudflare rows of one site and day, and moves the link forward, in one
 * transaction that holds the lock on the link row. Returns false and writes nothing when the
 * link is gone or uses another zone now.
 *
 * Lock order: the domain row first (FOR KEY SHARE, the lock that the foreign key check of the
 * day rows takes anyway), then the link row (FOR UPDATE). The delete of a domain locks the
 * domain first and then cascades to the link, so both sides take the locks in the same order.
 */
export async function replaceDay(
  domainId: string,
  zoneRowId: string,
  day: string,
  result: DayResult,
  progress: DayProgress = {},
): Promise<boolean> {
  return db.transaction(async (tx) => {
    const [domain] = await tx
      .select({ id: domains.id })
      .from(domains)
      .where(eq(domains.id, domainId))
      .for('key share');
    if (!domain) return false;
    const [link] = await tx
      .select({ lastError: cloudflareDomainLinks.lastError })
      .from(cloudflareDomainLinks)
      .where(sameLink(domainId, zoneRowId))
      .for('update');
    if (!link) return false;

    for (const table of [aiBotDaily, aiBotPageDaily]) {
      await tx
        .delete(table)
        .where(and(eq(table.domainId, domainId), eq(table.source, SOURCE), eq(table.date, day)));
    }
    const key = { domainId, source: SOURCE, date: day };
    if (result.totals.length > 0) {
      await tx
        .insert(aiBotDaily)
        .values(result.totals.map((t) => ({ ...key, ...t, estimated: result.estimated })));
    }
    for (let i = 0; i < result.pages.length; i += INSERT_CHUNK) {
      const chunk = result.pages.slice(i, i + INSERT_CHUNK).map(({ path, ...page }) => {
        const stored = storedPath(path);
        return { ...key, ...page, path: stored.path, pathHash: stored.hash };
      });
      await tx.insert(aiBotPageDaily).values(chunk);
    }

    await tx
      .update(cloudflareDomainLinks)
      .set({
        ...progress,
        ...(result.totals.length > 0 ? { hasTraffic: true } : {}),
        lastError: link.lastError === ZONE_MISSING ? ZONE_MISSING : null,
        updatedAt: new Date(),
      })
      .where(sameLink(domainId, zoneRowId));
    return true;
  });
}

/** Writes an error label on the link. The label of a missing zone stays. */
export async function storeLinkError(
  domainId: string,
  zoneRowId: string,
  label: string,
): Promise<void> {
  await db
    .update(cloudflareDomainLinks)
    .set({ lastError: label, updatedAt: new Date() })
    .where(
      and(
        sameLink(domainId, zoneRowId),
        or(
          isNull(cloudflareDomainLinks.lastError),
          ne(cloudflareDomainLinks.lastError, ZONE_MISSING),
        ),
      ),
    );
}

export async function storeHasTraffic(
  domainId: string,
  zoneRowId: string,
  hasTraffic: boolean,
): Promise<void> {
  await db
    .update(cloudflareDomainLinks)
    .set({ hasTraffic, updatedAt: new Date() })
    .where(sameLink(domainId, zoneRowId));
}

/**
 * Stores the bots that robots.txt blocks. Null means that the file could not be read: the
 * check time goes, and the old list is not used without it.
 */
export async function storeRobotsCheck(
  domainId: string,
  blockedBots: string[] | null,
  checkedAt: Date,
): Promise<void> {
  await db
    .update(aiBotSites)
    .set({
      ...(blockedBots
        ? { robotsBlockedBots: blockedBots, robotsCheckedAt: checkedAt }
        : { robotsCheckedAt: null }),
      updatedAt: new Date(),
    })
    .where(eq(aiBotSites.domainId, domainId));
}
