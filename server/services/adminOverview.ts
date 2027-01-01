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
  ofOrigin,
  originOf,
  readAccounts,
  rowsOf,
  scanChannel,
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
  /** The new accounts of each day, week or month, by where they started. */
  accountColumns: ({ date: string } & Record<Origin, number>)[];
  /** The scans of the period by where somebody started them. */
  scanChannels: Record<Channel, number>;
  scanColumns: ({ date: string } & Record<Channel, number>)[];
  topDomains: { domain: string; count: number }[];
  planDistribution: ReturnType<typeof countUsersByPlan>;
}

interface DayRow {
  date: string;
  channel: Channel;
  scans: number;
  complete: number;
  failed: number;
}

const TOP_DOMAINS = 10;
const utcDay = (column: ReturnType<typeof sql>) => sql`(${column} at time zone 'utc')::date::text`;

export async function getOverview(
  period: Period,
  who: Who,
  origin: Origin | null = null,
): Promise<Overview> {
  const scope = await userScope(who, origin);
  const before = periodBefore(period);
  const scanRow = scope.scan(sql`r`);
  const isNow = inPeriod(sql`at`, period);
  const isBefore = before ? inPeriod(sql`at`, before) : sql`false`;

  const [scanDays, users, started, active, topDomains, plans] = await Promise.all([
    rowsOf<DayRow>(sql`
      select ${utcDay(sql`r.created_at`)} as date, ${scanChannel(sql`r`)} as channel,
        count(*)::int as scans,
        count(*) filter (where status = 'complete')::int as complete,
        count(*) filter (where status = 'failed')::int as failed
      from analysis_reports r where ${scanRow} group by 1, 2 order by 1`),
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

  const accounts = ofOrigin(started, origin);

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
  const noOrigin = each(ORIGINS, () => 0);
  const noChannel = each(CHANNELS, () => 0);
  const accountColumns = groupDays(
    starts.map((start) => ({ ...noOrigin, date: start.date, [start.origin]: 1 })),
    ORIGINS.map(({ id }) => id),
    from,
    period.to,
    bucket,
  );
  const scanColumns = groupDays(
    now.map(({ date, channel, scans }) => ({ ...noChannel, date, [channel]: scans })),
    CHANNELS.map(({ id }) => id),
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
    origins: each(ORIGINS, (id) => starts.filter((start) => start.origin === id).length),
    channels: each(CHANNELS, (id) => ofChannel(id)?.now ?? 0),
    accountColumns,
    scanChannels: each(CHANNELS, (id) =>
      sum(
        now.filter(({ channel }) => channel === id),
        'scans',
      ),
    ),
    scanColumns,
    topDomains,
    planDistribution: countUsersByPlan(plans),
  };
}
