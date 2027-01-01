import { sql } from 'drizzle-orm';
import { CHANNELS, ORIGINS, type Channel, type Origin } from '@shared/accountOrigins';
import { bucketFor, groupDays, type Bucket } from '@shared/analyticsPeriod';
import { countUsersByPlan } from '@shared/plans';
import { inPeriod, periodBefore, type Period } from '../utils/analyticsPeriod';
import {
  RETURN_EXACT_FROM,
  activity,
  each,
  isoDay,
  originOf,
  readAccounts,
  rowsOf,
} from './accountInsights';
import { hostOf, userScope, type Who } from './realUsers';

/** The number of the period and of as many days before it. Null for all time. */
interface Change {
  now: number;
  before: number | null;
}

/** The accounts and scans of the admin page. */
export interface Overview {
  from: string;
  to: string;
  bucket: Bucket;
  totalAccounts: number;
  totalScans: number;
  /** New accounts, also invited persons. */
  accounts: Change;
  scans: Change;
  active: Change;
  /** The first day with the use of the website. Before it, accounts are missing in `active`. */
  activeFrom: string;
  finished: { complete: number; failed: number };
  /** The new accounts by where they started. */
  origins: Record<Origin, number>;
  /** The active accounts by where they work. An account can be in more than one. */
  channels: Record<Channel, number>;
  columns: ({ date: string; scans: number } & Record<Origin, number>)[];
  topDomains: { domain: string; count: number }[];
  planDistribution: ReturnType<typeof countUsersByPlan>;
}

interface DayRow {
  date: string;
  scans: number;
  complete: number;
  failed: number;
}

const TOP_DOMAINS = 10;
const utcDay = (column: ReturnType<typeof sql>) => sql`(${column} at time zone 'utc')::date::text`;

export async function getOverview(period: Period, who: Who): Promise<Overview> {
  const scope = await userScope(who);
  const before = periodBefore(period);
  const scanRow = scope.scan({
    userId: sql`r.user_id`,
    createdAt: sql`r.created_at`,
    url: sql`r.url`,
  });
  const isNow = inPeriod(sql`at`, period);
  const isBefore = before ? inPeriod(sql`at`, before) : sql`false`;

  const [scanDays, users, accounts, active, topDomains, plans] = await Promise.all([
    rowsOf<DayRow>(sql`
      select ${utcDay(sql`r.created_at`)} as date, count(*)::int as scans,
        count(*) filter (where status = 'complete')::int as complete,
        count(*) filter (where status = 'failed')::int as failed
      from analysis_reports r where ${scanRow} group by 1 order by 1`),
    rowsOf<{ total: number; before: number }>(sql`
      select count(*)::int as total, count(*) filter (where ${isBefore})::int as before
      from (select id, created_at as at from users) u where ${scope.account(sql`id`)}`),
    readAccounts(
      sql`select id, id as user_id, created_at from users where ${inPeriod(sql`created_at`, period)}`,
      who,
    ),
    // The row without a channel counts each account once.
    rowsOf<{ channel: Channel | null; now: number; before: number }>(sql`
      select channel, count(distinct user_id) filter (where ${isNow})::int as now,
        count(distinct user_id) filter (where ${isBefore})::int as before
      from (${activity((before ?? period).since, who)}) activity
      where ${scope.account(sql`user_id`)}
      group by grouping sets ((), (channel))`),
    rowsOf<Overview['topDomains'][number]>(sql`
      select ${hostOf(sql`r.url`)} as domain, count(*)::int as count
      from analysis_reports r where ${inPeriod(sql`r.created_at`, period)} and ${scanRow}
      group by 1 order by count desc, domain limit ${TOP_DOMAINS}`),
    rowsOf<{ plan: string; count: number }>(sql`
      select plan, count(*)::int as count from users where ${scope.account(sql`id`)} group by plan`),
  ]);

  const scansIn = (days: { from: string | null; to: string }) =>
    scanDays.filter(({ date }) => date >= (days.from ?? '') && date <= days.to);
  const sum = (rows: DayRow[], key: 'scans' | 'complete' | 'failed') =>
    rows.reduce((total, row) => total + row[key], 0);
  const now = scansIn(period);

  const starts = accounts.map((account) => ({
    date: isoDay(account.signedUp),
    origin: originOf(account),
  }));
  // All time starts with the first account or scan.
  const from = period.from ?? [...starts, ...now].map(({ date }) => date).sort()[0] ?? period.to;
  const bucket = bucketFor(from, period.to);
  const none = each(ORIGINS, () => 0);
  const columns = groupDays(
    [
      ...now.map(({ date, scans }) => ({ ...none, date, scans })),
      ...starts.map(({ date, origin }) => ({ ...none, date, scans: 0, [origin]: 1 })),
    ],
    ['scans', ...ORIGINS.map(({ id }) => id)],
    from,
    period.to,
    bucket,
  );
  const ofChannel = (id: Channel | null) => active.find(({ channel }) => channel === id);
  const isActiveKnown = before?.from != null && before.from >= RETURN_EXACT_FROM;
  return {
    from,
    to: period.to,
    bucket,
    totalAccounts: users[0].total,
    totalScans: sum(scanDays, 'scans'),
    accounts: { now: accounts.length, before: before && users[0].before },
    scans: { now: sum(now, 'scans'), before: before && sum(scansIn(before), 'scans') },
    active: {
      now: ofChannel(null)?.now ?? 0,
      before: isActiveKnown ? (ofChannel(null)?.before ?? 0) : null,
    },
    activeFrom: RETURN_EXACT_FROM,
    finished: { complete: sum(now, 'complete'), failed: sum(now, 'failed') },
    origins: each(ORIGINS, (id) => starts.filter(({ origin }) => origin === id).length),
    channels: each(CHANNELS, (id) => ofChannel(id)?.now ?? 0),
    columns,
    topDomains,
    planDistribution: countUsersByPlan(plans),
  };
}
