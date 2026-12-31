import { sql } from 'drizzle-orm';
import { CLIENT_ERROR_EVENT, SERVER_ERROR_EVENT } from '@shared/clientErrors';
import {
  ALL_EVENTS_DAYS,
  PLAN_ENDED,
  activity,
  at,
  countActivation,
  notOurs,
  readAccounts,
  rowsOf,
  signups,
  type Channel,
} from './accountInsights';
import { IS_VISITOR, VISITORS_START } from './adminFunnel';

/** One week for the Monday email. Our own accounts count nowhere. */
export interface WeekNumbers {
  /** Null for a week that started before the count of the visitors. */
  visitors: number | null;
  scanVisitors: number;
  newAccounts: number;
  activated: number;
  active: Record<Channel, number>;
  newTrials: number;
  newCustomers: number;
  cancelScheduled: number;
  trialsEndedUnpaid: number;
  customersEnded: number;
  deleted: number;
  newErrorTypes: number;
}

type Visitors = Pick<WeekNumbers, 'visitors' | 'scanVisitors'>;
type Plans = Pick<
  WeekNumbers,
  | 'newTrials'
  | 'newCustomers'
  | 'cancelScheduled'
  | 'trialsEndedUnpaid'
  | 'customersEnded'
  | 'deleted'
>;

const DAY_MS = 24 * 60 * 60 * 1000;

/** The 7 days from that Monday, UTC. */
export async function getWeekNumbers(weekStart: Date): Promise<WeekNumbers> {
  const end = new Date(weekStart.getTime() + 7 * DAY_MS);
  const inWeek = sql`created_at >= ${at(weekStart)} and created_at < ${at(end)}`;
  const isCustomer = await notOurs();

  const [[visitors], accounts, channels, [plans], [errors]] = await Promise.all([
    // The visitor code changes each day, so a visitor counts once a day, as in the funnel.
    rowsOf<Visitors>(sql`
      select
        case when ${VISITORS_START} <= ${at(weekStart)}
          then count(distinct session_id) filter (where ${IS_VISITOR})::int end as visitors,
        count(distinct session_id) filter (where event_type = 'scan_started')::int as "scanVisitors"
      from app_events
      where event_type in ('visitor_active', 'scan_started') and traffic = 'person' and ${inWeek}`),
    readAccounts(sql`select * from (${signups(weekStart)}) signups where created_at < ${at(end)}`),
    rowsOf<{ channel: Channel; accounts: number }>(sql`
      select channel, count(distinct user_id)::int as accounts
      from (${activity(weekStart)}) activity
      where at < ${at(end)} and ${isCustomer(sql`user_id`)}
      group by channel`),
    rowsOf<Plans>(sql`
      select
        count(*) filter (where kind = 'plan_changed' and from_plan = 'free' and trial)::int as "newTrials",
        count(*) filter (where kind = 'first_payment')::int as "newCustomers",
        count(*) filter (where kind = 'cancel_scheduled')::int as "cancelScheduled",
        count(*) filter (where ${PLAN_ENDED} and paid is not true)::int as "trialsEndedUnpaid",
        count(*) filter (where ${PLAN_ENDED} and paid)::int as "customersEnded",
        count(*) filter (where kind = 'deleted')::int as deleted
      from account_history
      where not internal and (user_id is null or ${isCustomer(sql`user_id`)}) and ${inWeek}`),
    // A browser error of a bot does not count, as for the email of a new error.
    rowsOf<{ types: number }>(sql`
      select count(*)::int as types from (
        select 1 from app_events
        where event_type in (${CLIENT_ERROR_EVENT}, ${SERVER_ERROR_EVENT})
          and event_data->>'fingerprint' is not null
          and (event_type = ${SERVER_ERROR_EVENT} or traffic is distinct from 'bot')
          and created_at >= ${at(new Date(weekStart.getTime() - ALL_EVENTS_DAYS * DAY_MS))}
          and created_at < ${at(end)}
        group by event_data->>'fingerprint'
        having min(created_at) >= ${at(weekStart)}
      ) first_seen`),
  ]);

  const activeOn = (channel: Channel) =>
    channels.find((row) => row.channel === channel)?.accounts ?? 0;
  const { accounts: newAccounts, activated } = countActivation(accounts);
  return {
    ...visitors,
    newAccounts,
    activated,
    active: { web: activeOn('web'), agent: activeOn('agent'), api: activeOn('api') },
    ...plans,
    newErrorTypes: errors.types,
  };
}
