import { sql } from 'drizzle-orm';
import { db } from '../db';
import { ownAddress } from '../utils/ownAddress';

/** The steps of one day. A visitor counts once a day: the visitor code changes at midnight UTC. */
export interface FunnelDay {
  date: string;
  visitors: number;
  scans: number;
  reports: number;
  /** Saw the prompt to sign up. */
  gate: number;
  signups: number;
  paid: number;
}

export interface Funnel {
  days: FunnelDay[];
  totals: Omit<FunnelDay, 'date'>;
  /** The first day with a visitor number (UTC), or null when the whole window has one. */
  visitorsSince: string | null;
}

export interface SourceRow {
  source: string;
  visitors: number;
  scans: number;
  signups: number;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** The first moment of the UTC day that starts a window of `days` days, today included. */
function windowStart(days: number): Date {
  const today = Math.floor(Date.now() / DAY_MS) * DAY_MS;
  return new Date(today - (days - 1) * DAY_MS);
}

/**
 * A visitor did something on the page (`visitor_active`). A page view alone is
 * not enough: most of them come from scrapers with the name of a normal browser.
 */
export const IS_VISITOR = sql`event_type = 'visitor_active' and traffic = 'person'`;

/** When the count of the visitors started. Null before the first one. */
export const VISITORS_START = sql`(select min(created_at) from app_events where event_type = 'visitor_active')`;

/**
 * Visitors, scans and reports count people only. Sign-ups and paid plans leave
 * out only our own accounts, because a sign-up can come from the WordPress
 * plugin or from an agent.
 */
export async function getFunnel(days: number): Promise<Funnel> {
  const since = windowStart(days).toISOString();
  const { rows } = await db.execute(sql`
    with days as (
      select generate_series(
        (${since}::timestamptz at time zone 'utc')::date,
        (now() at time zone 'utc')::date,
        interval '1 day'
      )::date as day
    ),
    counts as (
      select
        (created_at at time zone 'utc')::date as day,
        count(distinct session_id) filter (where ${IS_VISITOR}) as visitors,
        count(distinct session_id) filter (where event_type = 'scan_started' and traffic = 'person') as scans,
        count(distinct session_id) filter (where event_type = 'report_viewed' and traffic = 'person') as reports,
        count(distinct session_id) filter (where event_type = 'signup_gate_shown' and traffic = 'person') as gate,
        count(*) filter (where event_type = 'signup' and traffic is distinct from 'internal') as signups,
        count(*) filter (where event_type = 'plan_started' and traffic is distinct from 'internal') as paid
      from app_events
      where event_type in ('visitor_active', 'scan_started', 'report_viewed', 'signup_gate_shown', 'signup', 'plan_started')
        and created_at >= ${since}::timestamptz
      group by 1
    )
    select days.day::text as date,
      coalesce(visitors, 0)::int as visitors,
      coalesce(scans, 0)::int as scans,
      coalesce(reports, 0)::int as reports,
      coalesce(gate, 0)::int as gate,
      coalesce(signups, 0)::int as signups,
      coalesce(paid, 0)::int as paid
    from days left join counts on counts.day = days.day
    order by days.day
  `);
  const list = rows as unknown as FunnelDay[];
  const start = await db.execute(
    sql`select (${VISITORS_START} at time zone 'utc')::date::text as day`,
  );
  const { day: firstDay } = start.rows[0] as { day: string | null };
  const total = (key: keyof Funnel['totals']) => list.reduce((sum, day) => sum + day[key], 0);
  return {
    days: list,
    visitorsSince: firstDay !== null && firstDay > list[0].date ? firstDay : null,
    totals: {
      visitors: total('visitors'),
      scans: total('scans'),
      reports: total('reports'),
      gate: total('gate'),
      signups: total('signups'),
      paid: total('paid'),
    },
  };
}

/**
 * Where people come from: `utm:` and the source of the campaign, or else the
 * site of the page before, without `www.`. A visitor has the first source of
 * the day. A sign-up has its own source, also when it is not from a browser.
 */
export async function getSources(days: number): Promise<SourceRow[]> {
  const host = new URL(ownAddress()).hostname.replace(/^www\./, '');
  // A sign-in with Google comes back from accounts.google.com.
  const own = [host, 'localhost', '127.0.0.1', 'accounts.google.com'];
  const since = sql`${windowStart(days).toISOString()}::timestamptz`;
  const campaign = sql`'utm:' || nullif(trim(event_data->'utm'->>'utm_source'), '')`;
  const { rows } = await db.execute(sql`
    with views as (
      select session_id, created_at, coalesce(${campaign},
        substring(event_data->>'referrer' from '^https?://(?:www\\.)?([^/:?#]+)')) as source
      from app_events
      where event_type = 'page_view' and traffic = 'person' and created_at >= ${since}
    ),
    visitors as (
      select distinct on (session_id) session_id, source from views
      where source <> all(${sql.param(own)}::text[])
        and session_id in (
          select session_id from app_events where ${IS_VISITOR} and created_at >= ${since}
        )
      order by session_id, created_at
    ),
    scans as (
      select distinct session_id from app_events
      where event_type = 'scan_started' and traffic = 'person' and created_at >= ${since}
    ),
    counts as (
      select source, 1 as visitor, (scans.session_id is not null)::int as scan, 0 as signup
      from visitors left join scans on scans.session_id = visitors.session_id
      union all
      select coalesce(${campaign}, event_data->>'source'), 0, 0, 1
      from app_events
      where event_type = 'signup' and traffic is distinct from 'internal' and created_at >= ${since}
    )
    select source, sum(visitor)::int as visitors, sum(scan)::int as scans, sum(signup)::int as signups
    from counts
    where source is not null
    group by source
    order by visitors desc, signups desc, source
    limit 20
  `);
  return rows as unknown as SourceRow[];
}
