import { and, desc, eq, gte, inArray, lte, ne, sql } from 'drizzle-orm';
import { db } from '../../db';
import { aiBotPageDaily } from '@shared/schemas/aiBots';

/** The most paths that one view holds in memory. The paths with the fewest visits go. */
const MAX_PATHS = 5000;

export interface PageSumQuery {
  domainId: string;
  source: string;
  /** Inclusive days. */
  range: { start: string; end: string };
  bots: string[];
}

/** The visits of one path in the range. Refused visits are not in it. */
export interface PageSum {
  path: string;
  visits: number;
  bots: string[];
  lastReadDay: string | null;
  /** The last day with "not found" or "server error". */
  lastErrorDay: string | null;
  /** The error status with the most visits on that day, and these visits. */
  errorStatus: number | null;
  errorVisits: number | null;
}

/** The visits by path, most visits first. */
export async function sumPageRows(q: PageSumQuery, limit = MAX_PATHS): Promise<PageSum[]> {
  const t = aiBotPageDaily;
  const rows = db
    .select({
      path: t.path,
      date: t.date,
      bot: t.bot,
      status: t.status,
      outcome: t.outcome,
      visits: t.visits,
      // All bots together, to find the status with the most visits on a day.
      statusVisits:
        sql<number>`sum(${t.visits}) OVER (PARTITION BY ${t.path}, ${t.date}, ${t.status})`.as(
          'status_visits',
        ),
    })
    .from(t)
    .where(
      and(
        eq(t.domainId, q.domainId),
        eq(t.source, q.source),
        gte(t.date, q.range.start),
        lte(t.date, q.range.end),
        inArray(t.bot, q.bots),
        ne(t.outcome, 'refused'),
      ),
    )
    .as('r');
  const total = sql<number>`sum(${rows.visits})::int`;
  const isError = sql`${rows.outcome} IN ('not_found', 'server_error')`;
  const worstFirst = sql`${rows.date} DESC, ${rows.statusVisits} DESC, ${rows.status}`;
  return db
    .select({
      path: rows.path,
      visits: total,
      bots: sql<string[]>`array_agg(DISTINCT ${rows.bot}::text)`,
      lastReadDay: sql<
        string | null
      >`(max(${rows.date}) FILTER (WHERE ${rows.outcome} = 'read'))::text`,
      lastErrorDay: sql<string | null>`(max(${rows.date}) FILTER (WHERE ${isError}))::text`,
      errorStatus: sql<
        number | null
      >`((array_agg(${rows.status} ORDER BY ${worstFirst}) FILTER (WHERE ${isError}))[1])::int`,
      errorVisits: sql<
        number | null
      >`((array_agg(${rows.statusVisits} ORDER BY ${worstFirst}) FILTER (WHERE ${isError}))[1])::int`,
    })
    .from(rows)
    .groupBy(rows.path)
    .orderBy(desc(total), rows.path)
    .limit(limit);
}
