import { and, desc, eq, gte, inArray, lte, sql } from 'drizzle-orm';
import { db } from '../../db';
import { aiBotPageDaily } from '@shared/schemas/aiBots';

/** The most rows that one view holds in memory. The rows with the fewest visits go. */
const MAX_ROWS = 5000;

export interface PageSumQuery {
  domainId: string;
  source: string;
  /** Inclusive days. */
  range: { start: string; end: string };
  bots: string[];
}

/** The visits of one path with one status in the range. */
export interface PageSum {
  path: string;
  status: number;
  outcome: string;
  visits: number;
  bots: string[];
}

/** The visits by path and status, most visits first. */
export async function sumPageRows(q: PageSumQuery, limit = MAX_ROWS): Promise<PageSum[]> {
  const { path, status, outcome, visits, bot, domainId, source, date } = aiBotPageDaily;
  const total = sql<number>`sum(${visits})::int`;
  return db
    .select({
      path,
      status,
      outcome,
      visits: total,
      bots: sql<string[]>`array_agg(DISTINCT ${bot}::text)`,
    })
    .from(aiBotPageDaily)
    .where(
      and(
        eq(domainId, q.domainId),
        eq(source, q.source),
        gte(date, q.range.start),
        lte(date, q.range.end),
        inArray(bot, q.bots),
      ),
    )
    .groupBy(path, status, outcome)
    .orderBy(desc(total), path, status)
    .limit(limit);
}
