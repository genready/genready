import { sql } from 'drizzle-orm';
import type { SourceRow, Sources } from '@shared/trafficSources';
import { db } from '../db';
import { inPeriod, type Period } from '../utils/analyticsPeriod';
import { countryOf } from '../utils/ipCountry';
import { ownAddress } from '../utils/ownAddress';
import { sourceOf } from '../utils/trafficSource';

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
export async function getFunnel(period: Period): Promise<Funnel> {
  const isIn = inPeriod(sql`created_at`, period);
  const { rows } = await db.execute(sql`
    with days as (
      select generate_series(
        -- All time starts with the first event.
        coalesce(${period.from}::date,
          (select (min(created_at) at time zone 'utc')::date from app_events), ${period.to}::date),
        ${period.to}::date,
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
        and ${isIn}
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

type Counts = Pick<SourceRow, 'visitors' | 'scans' | 'signups'>;

/** One row for each `key`, the biggest first. */
function addUp<T extends object>(
  rows: (T & Counts)[],
  key: (row: T & Counts) => string,
): (T & Counts)[] {
  const sums = new Map<string, T & Counts>();
  for (const row of rows) {
    const sum = sums.get(key(row));
    sums.set(
      key(row),
      sum
        ? {
            ...sum,
            visitors: sum.visitors + row.visitors,
            scans: sum.scans + row.scans,
            signups: sum.signups + row.signups,
          }
        : row,
    );
  }
  return [...sums.values()].sort(
    (a, b) => b.visitors - a.visitors || b.signups - a.signups || key(a).localeCompare(key(b)),
  );
}

/**
 * Where people come from: the source of the campaign, or else the site of the
 * page before, and the country of the shortened address. A visitor has the
 * first source of the day. A sign-up has its own source, also when it is not
 * from a browser.
 */
export async function getSources(period: Period): Promise<Sources> {
  const product = new URL(ownAddress()).hostname.replace(/^www\./, '');
  // A sign-in with Google comes back from accounts.google.com.
  const own = sql`${sql.param([product, 'localhost', '127.0.0.1', 'accounts.google.com'])}::text[]`;
  const isIn = inPeriod(sql`created_at`, period);
  const campaign = sql`nullif(trim(event_data->'utm'->>'utm_source'), '')`;
  const { rows } = await db.execute(sql`
    with visitors as (
      select session_id, min(ip_address) as ip from app_events
      where ${IS_VISITOR} and session_id is not null and ${isIn}
      group by session_id
    ),
    views as (
      select session_id, created_at, ${campaign} as campaign,
        substring(event_data->>'referrer' from '^https?://(?:www\\.)?([^/:?#]+)') as host
      from app_events
      where event_type = 'page_view' and traffic = 'person' and ${isIn}
    ),
    sources as (
      select distinct on (session_id) session_id, campaign, host from views
      where campaign is not null or host <> all(${own})
      order by session_id, created_at
    ),
    scans as (
      select distinct session_id from app_events
      where event_type = 'scan_started' and traffic = 'person' and ${isIn}
    ),
    counts as (
      select campaign, host, ip, 1 as visitor, (scans.session_id is not null)::int as scan, 0 as signup
      from visitors left join sources using (session_id) left join scans using (session_id)
      union all
      select ${campaign}, regexp_replace(event_data->>'source', '^www\\.', ''), ip_address, 0, 0, 1
      from app_events
      where event_type = 'signup' and traffic is distinct from 'internal' and ${isIn}
    )
    select grouping(ip) = 1 as "isSource", campaign, host, ip,
      sum(visitor)::int as visitors, sum(scan)::int as scans, sum(signup)::int as signups
    from counts
    group by grouping sets ((campaign, host), (ip))
  `);
  const all = rows as unknown as (Counts & {
    isSource: boolean;
    campaign: string | null;
    host: string | null;
    ip: string | null;
  })[];
  const numbers = ({ visitors, scans, signups }: Counts) => ({ visitors, scans, signups });
  return {
    sources: addUp(
      all.filter((row) => row.isSource).map((row) => ({ ...sourceOf(row), ...numbers(row) })),
      ({ kind, name }) => `${kind} ${name}`,
    ),
    countries: addUp(
      all
        .filter((row) => !row.isSource)
        .map((row) => ({ country: countryOf(row.ip), ...numbers(row) })),
      ({ country }) => country ?? '',
    ),
  };
}
