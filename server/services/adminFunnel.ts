import { sql } from 'drizzle-orm';
import { db } from '../db';
import { ownAddress } from '../utils/ownAddress';

/** The steps of one day. A visitor counts once a day: the visitor code changes at midnight UTC. */
export interface FunnelDay {
  date: string;
  visitors: number;
  scans: number;
  reports: number;
  signups: number;
  paid: number;
}

export interface Funnel {
  days: FunnelDay[];
  totals: Omit<FunnelDay, 'date'>;
}

export interface ReferrerRow {
  source: string;
  count: number;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** The first moment of the UTC day that starts a window of `days` days, today included. */
function windowStart(days: number): Date {
  const today = Math.floor(Date.now() / DAY_MS) * DAY_MS;
  return new Date(today - (days - 1) * DAY_MS);
}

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
        count(distinct session_id) filter (where event_type = 'page_view' and traffic = 'person') as visitors,
        count(distinct session_id) filter (where event_type = 'scan_started' and traffic = 'person') as scans,
        count(distinct session_id) filter (where event_type = 'report_viewed' and traffic = 'person') as reports,
        count(*) filter (where event_type = 'signup' and traffic is distinct from 'internal') as signups,
        count(*) filter (where event_type = 'plan_started' and traffic is distinct from 'internal') as paid
      from app_events
      where event_type in ('page_view', 'scan_started', 'report_viewed', 'signup', 'plan_started')
        and created_at >= ${since}::timestamptz
      group by 1
    )
    select days.day::text as date,
      coalesce(visitors, 0)::int as visitors,
      coalesce(scans, 0)::int as scans,
      coalesce(reports, 0)::int as reports,
      coalesce(signups, 0)::int as signups,
      coalesce(paid, 0)::int as paid
    from days left join counts on counts.day = days.day
    order by days.day
  `);
  const list = rows as unknown as FunnelDay[];
  const total = (key: keyof Funnel['totals']) => list.reduce((sum, day) => sum + day[key], 0);
  return {
    days: list,
    totals: {
      visitors: total('visitors'),
      scans: total('scans'),
      reports: total('reports'),
      signups: total('signups'),
      paid: total('paid'),
    },
  };
}

/** Where people come from: the site of the page before, or `utm:` and the source of the campaign. */
export async function getReferrers(days: number): Promise<ReferrerRow[]> {
  const host = new URL(ownAddress()).hostname;
  const own = [host, `www.${host}`, 'localhost', '127.0.0.1'];
  const { rows } = await db.execute(sql`
    with views as (
      select event_data
      from app_events
      where event_type = 'page_view' and traffic = 'person'
        and created_at >= ${windowStart(days).toISOString()}::timestamptz
    ),
    sources as (
      select substring(event_data->>'referrer' from '^https?://([^/:?#]+)') as source
      from views
      union all
      select 'utm:' || nullif(trim(event_data->'utm'->>'utm_source'), '')
      from views
    )
    select source, count(*)::int as count
    from sources
    where source is not null
      and source not in (${sql.join(
        own.map((host) => sql`${host}`),
        sql`, `,
      )})
    group by source
    order by count desc, source
    limit 20
  `);
  return rows as unknown as ReferrerRow[];
}
