import { sql, type SQL } from 'drizzle-orm';
import { ORIGINS, CHANNELS, type Channel, type Origin } from '@shared/accountOrigins';
import { db } from '../db';
import { inPeriod, type Period } from '../utils/analyticsPeriod';
import { internalUserIds } from './internalAccounts';
import { knownClient } from './oauth/knownClient';
import type { Who } from './realUsers';

/**
 * The numbers of accounts for the admin page: how many start, get a result,
 * come back, use a feature, pay and leave. Our own accounts count nowhere.
 * A week starts on Monday, in UTC.
 */

/** An account is activated when it has a finished scan at most this many days after the sign-up. */
export const ACTIVATION_DAYS = 7;
/** The first full UTC day with a `page_view` for the pages of the app. Before it, returns are missing. */
export const RETURN_EXACT_FROM = '2026-12-31';
/** How many weeks after the sign-up the page follows an account. */
const RETURN_WEEKS = 8;
const MAX_ACCOUNTS = 200;
const PLAN_ROWS = 50;

interface Activation {
  accounts: number;
  activated: number;
}

export interface CohortRow extends Activation {
  /** The Monday, UTC, 'YYYY-MM-DD'. */
  week: string;
  /** Index 0 is week 1 after the week of the sign-up. Only weeks that are complete. */
  active: number[];
}

/** The accounts that signed up in a period. */
export interface Cohorts {
  /** One row for each week of sign-ups, the newest first. */
  rows: CohortRow[];
  total: Activation & {
    medianHoursToFirstScan: number | null;
    origins: Record<Origin, Activation>;
    /** Index 0 is week 1. `accounts` are those for which this week is complete. */
    active: { accounts: number; active: number }[];
    /** The accounts that came back, by where they work. */
    channels: Record<Channel, number>;
  };
}

export interface FeatureRow {
  id: string;
  label: string;
  accounts: number;
}

export interface PlansView {
  now: { customers: number; trials: number; cancelScheduled: number };
  /** What happened in the period. So do `reasons` and `rows`. */
  period: { started: number; trialsEndedUnpaid: number; customersEnded: number; deleted: number };
  customersAtMonthStart: number;
  customersEndedThisMonth: number;
  reasons: { reason: string; count: number }[];
  rows: {
    at: string;
    kind: string;
    fromPlan: string | null;
    toPlan: string | null;
    detail: string | null;
    userId: string | null;
  }[];
}

export interface AccountRow {
  id: string;
  email: string;
  plan: string;
  createdAt: string;
  activated: boolean;
  origin: Origin;
  lastActiveAt: string | null;
  channels: Channel[];
}

export interface AccountFilter {
  week?: string;
  activated?: boolean;
  feature?: string;
}

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
const WEEK_MS = 7 * DAY_MS;
/** Longer than the 12 months that an event stays. */
export const ALL_EVENTS_DAYS = 400;

const daysAgo = (days: number) => new Date(Date.now() - days * DAY_MS);
export const isoDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** The Monday of the week of a time, UTC. 1970-01-05 was a Monday. */
export const weekStart = (ms: number): number =>
  Math.floor((ms - 4 * DAY_MS) / WEEK_MS) * WEEK_MS + 4 * DAY_MS;

export async function rowsOf<T>(query: SQL): Promise<T[]> {
  return (await db.execute(query)).rows as unknown as T[];
}

export const at = (time: Date) => sql`${time.toISOString()}::timestamptz`;
const ms = (column: SQL) => sql`(extract(epoch from ${column}) * 1000)::float8`;
export const isPaid = (plan: SQL) => sql`${plan} not in ('free', 'internal', 'selfhost')`;

/** A row of account_history at which a plan ends. `paid` says if it was a customer or a trial. */
export const PLAN_ENDED = sql`(${isPaid(sql`from_plan`)}
  and (kind = 'deleted' or (kind = 'plan_changed' and to_plan = 'free')))`;

/** With an origin: only the accounts that started there. */
export async function notOurs(origin: Origin | null = null): Promise<(userId: SQL) => SQL> {
  const [ids, isFrom] = await Promise.all([internalUserIds(), startedAt(origin)]);
  return (userId) => sql`(${userId} <> all(${sql.param(ids)}::uuid[]) and ${isFrom(userId)})`;
}

/** Finished scans of a person: single pages, and whole sites. The pages of a site scan are no scans. */
const PAGE_SCANS = sql`
  select user_id, created_at as at from analysis_reports r
  where status = 'complete' and user_id is not null
    and not exists (select 1 from site_analysis_pages p where p.analysis_report_id = r.id)`;
const SITE_SCANS = sql`
  select user_id, created_at as at from site_analyses where status = 'complete'`;

const IS_WORDPRESS_CALL = sql`user_agent like 'GenReady-WordPress/%'`;

/** The MCP server names itself since 2026-12-30. Before, it sent the name of Node. */
const IS_AGENT_CALL = sql`(user_agent like 'genready-mcp/%'
  or (user_agent = 'node' and created_at < '2026-12-30'::timestamptz))`;
/**
 * Where somebody started the scan `row` of analysis_reports. A scan over the API
 * has its call in the log at the same second. Without one (some days of November
 * 2026 have no log), an account with an agent used the agent.
 */
export const scanChannel = (row: SQL): SQL => sql`case coalesce(${row}.final_scores->>'source', '')
  when 'wordpress' then 'wordpress'
  when 'api' then coalesce((
    select case when ${IS_AGENT_CALL} then 'agent' when ${IS_WORDPRESS_CALL} then 'wordpress'
      else 'api' end
    from api_usage_log
    where user_id = ${row}.user_id and method = 'POST' and endpoint = '/analyze'
      and created_at between ${row}.created_at - interval '10 seconds'
        and ${row}.created_at + interval '10 seconds'
    -- The newer scans have the ID of their call.
    order by id::text is not distinct from ${row}.final_scores->>'apiUsageLogId' desc,
      abs(extract(epoch from created_at - ${row}.created_at)) limit 1
  ), case when exists (
    select 1 from oauth_tokens where user_id = ${row}.user_id and domain_id is null
  ) then 'agent' else 'api' end)
  else 'web' end`;
const IS_OTHER_CALL = sql`(${IS_AGENT_CALL} or ${IS_WORDPRESS_CALL}) is not true`;

const events = (since: Date, ...types: string[]) => sql`
  select user_id, created_at as at from app_events
  where event_type in (${sql.join(
    types.map((type) => sql`${type}`),
    sql`, `,
  )})
    and user_id is not null and traffic is distinct from 'internal' and created_at >= ${at(since)}`;

/** The first agent of each account. A WordPress site is no agent: its grant names the site. */
const firstAgents = () => sql`
  select distinct on (user_id) user_id, at, client from (
    select user_id, created_at as at, event_data->>'client' as client from app_events
    where event_type = 'agent_connected' and user_id is not null
      and traffic is distinct from 'internal'
    union all
    select user_id, created_at, client_name from oauth_tokens where domain_id is null
  ) connections order by user_id, at`;

/** What an account does by itself. Never `api_request` and never a scheduled scan. */
export const activity = (since: Date, who: Who = 'people') => {
  const isShown = (people: SQL) => (who === 'all' ? sql`true` : people);
  return sql`
  select user_id, created_at as at, 'web' as channel from app_events
  where event_type = 'page_view' and ${isShown(sql`(traffic = 'person' or traffic is null)`)}
    and user_id is not null and created_at >= ${at(since)}
  union all
  select user_id, created_at, 'agent' from app_events
  where event_type = 'mcp_tool_call' and ${isShown(sql`traffic is distinct from 'internal'`)}
    and user_id is not null and created_at >= ${at(since)}
  union all
  select user_id, created_at, case
    when ${IS_AGENT_CALL} then 'agent' when ${IS_WORDPRESS_CALL} then 'wordpress' else 'api' end
  from api_usage_log where created_at >= ${at(since)}`;
};

export interface Account {
  id: string | null;
  email: string | null;
  plan: string | null;
  createdVia: string | null;
  signedUp: number;
  firstScan: number | null;
  firstAgent: number | null;
  /** The name that the first agent gives itself. */
  agent: string | null;
}

/** The sign-ups of a period. The row of a deleted account has no user. */
export const signups = (period: Pick<Period, 'since' | 'until'>) => sql`
  select id, user_id, created_at from account_history
  where kind = 'signup' and not internal and ${inPeriod(sql`created_at`, period)}`;

/** `starts` has id, user_id and created_at. The newest first. A deleted account has no ID. */
export async function readAccounts(starts: SQL, who: Who = 'people'): Promise<Account[]> {
  const isShown = who === 'all' ? () => sql`true` : await notOurs();
  return rowsOf<Account>(sql`
    with starts as (${starts}),
    own as (select user_id from starts)
    select h.user_id as id, u.email, u.plan, u.created_via as "createdVia",
      ${ms(sql`h.created_at`)} as "signedUp",
      ${ms(sql`s.at`)} as "firstScan",
      ${ms(sql`a.at`)} as "firstAgent", a.client as agent
    from starts h
    left join users u on u.id = h.user_id
    left join (
      select user_id, min(at) as at from (${PAGE_SCANS} union all ${SITE_SCANS}) scans
      where user_id in (select user_id from own) group by user_id
    ) s on s.user_id = h.user_id
    left join (${firstAgents()}) a on a.user_id = h.user_id
    where h.user_id is null or ${isShown(sql`h.user_id`)}
    order by h.created_at desc, h.id desc`);
}

const isActivated = ({ firstScan, signedUp }: Account): boolean =>
  firstScan !== null && firstScan <= signedUp + ACTIVATION_DAYS * DAY_MS;

/** Cursor and the agents that we do not know are "other". */
const AGENT_ORIGINS: Record<string, Origin> = {
  claude: 'claude',
  claude_code: 'claude_code',
  chatgpt: 'chatgpt',
};

/** An account that connects an agent directly after the sign-up came because of the agent. */
export function originOf({
  createdVia,
  firstAgent,
  agent,
  signedUp,
}: Pick<Account, 'createdVia' | 'firstAgent' | 'agent' | 'signedUp'>): Origin {
  if (createdVia === 'wordpress' || createdVia === 'invite') return createdVia;
  if (firstAgent === null || firstAgent > signedUp + 10 * 60 * 1000) return 'web';
  return AGENT_ORIGINS[knownClient(agent)] ?? 'other_agent';
}

/** The condition for the accounts that started at `origin`, or for all accounts. */
export async function startedAt(origin: Origin | null): Promise<(userId: SQL) => SQL> {
  if (origin === null) return () => sql`true`;
  const accounts = await rowsOf<Account>(sql`
    select u.id, u.created_via as "createdVia", ${ms(sql`u.created_at`)} as "signedUp",
      ${ms(sql`a.at`)} as "firstAgent", a.client as agent
    from users u left join (${firstAgents()}) a on a.user_id = u.id`);
  const ids = accounts.filter((account) => originOf(account) === origin).map(({ id }) => id);
  return (userId) => sql`${userId} = any(${sql.param(ids)}::uuid[])`;
}

/** The source of a deleted account is not known, so it is in no filter. */
export const ofOrigin = (accounts: Account[], origin: Origin | null): Account[] =>
  origin === null
    ? accounts
    : accounts.filter((account) => account.id !== null && originOf(account) === origin);

/** One value for each origin or channel. */
export const each = <Id extends string, T>(list: readonly { id: Id }[], value: (id: Id) => T) =>
  Object.fromEntries(list.map(({ id }) => [id, value(id)])) as Record<Id, T>;

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  const value = sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
  return Math.round(value * 10) / 10;
}

export const countActivation = (accounts: Account[]): Activation => ({
  accounts: accounts.length,
  activated: accounts.filter(isActivated).length,
});

/** The weeks of an account with activity, and the channel. */
interface ActiveWeek {
  userId: string;
  week: number;
  channel: Channel;
}

const weeksAfter = (week: number, signedUp: number) => (week - weekStart(signedUp)) / WEEK_MS;
/** How many weeks after the sign-up are complete, 8 at most. */
const completeWeeks = (start: number) =>
  Math.min(RETURN_WEEKS, Math.max(0, weeksAfter(weekStart(Date.now()), start) - 1));

/** The accounts that signed up in a period: how many got a result, and how many came back. */
export async function getCohorts(period: Period, origin: Origin | null = null): Promise<Cohorts> {
  const accounts = ofOrigin(await readAccounts(signups(period)), origin);
  const last = weekStart(period.until.getTime() - 1);
  // All time starts with the first account.
  const oldest = accounts.at(-1)?.signedUp ?? last;
  const first = weekStart(period.from === null ? oldest : period.since.getTime());
  const activeWeeks = await rowsOf<ActiveWeek>(sql`
    select distinct user_id as "userId", channel,
      ${ms(sql`date_trunc('week', at at time zone 'utc') at time zone 'utc'`)} as week
    from (${activity(new Date(first))}) activity`);

  const signedUp = new Map(accounts.map((account) => [account.id, account.signedUp]));
  const returns = activeWeeks.flatMap(({ userId, channel, week }) => {
    const start = signedUp.get(userId);
    if (start === undefined) return [];
    const after = weeksAfter(week, start);
    const isCounted = after >= 1 && after <= completeWeeks(start);
    return isCounted ? [{ userId, channel, after, cohort: weekStart(start) }] : [];
  });
  const distinct = (rows: typeof returns) => new Set(rows.map(({ userId }) => userId)).size;

  const rows = Array.from({ length: (last - first) / WEEK_MS + 1 }, (_, i) => {
    const start = last - i * WEEK_MS;
    return {
      week: isoDay(start),
      ...countActivation(accounts.filter((account) => weekStart(account.signedUp) === start)),
      active: Array.from({ length: completeWeeks(start) }, (_, n) =>
        distinct(returns.filter((row) => row.cohort === start && row.after === n + 1)),
      ),
    };
  });
  const active = Array.from({ length: completeWeeks(first) }, (_, n) => ({
    accounts: accounts.filter((account) => completeWeeks(account.signedUp) > n).length,
    active: distinct(returns.filter((row) => row.after === n + 1)),
  }));
  return {
    rows,
    total: {
      ...countActivation(accounts),
      medianHoursToFirstScan: median(
        accounts
          .filter(isActivated)
          .map(
            (account) => Math.max(0, (account.firstScan as number) - account.signedUp) / HOUR_MS,
          ),
      ),
      origins: each(ORIGINS, (id) =>
        countActivation(accounts.filter((account) => originOf(account) === id)),
      ),
      active,
      channels: each(CHANNELS, (id) => distinct(returns.filter((row) => row.channel === id))),
    },
  };
}

interface Feature {
  label: string;
  /** Rows with user_id and at. */
  used: (since: Date) => SQL;
}

const apiCalls = (since: Date, condition: SQL) => sql`
  select user_id, created_at as at from api_usage_log
  where created_at >= ${at(since)} and ${condition}`;

/** In the order of the card. An account counts once. */
const FEATURES: Record<string, Feature> = {
  page_scan: { label: 'Page scan finished', used: () => PAGE_SCANS },
  site_scan: { label: 'Site scan finished', used: () => SITE_SCANS },
  report_tabs: {
    label: 'Opened a part of a report',
    used: (since) => events(since, 'report_tab_viewed'),
  },
  fix_taken: { label: 'Copied or downloaded a fix', used: (since) => events(since, 'fix_taken') },
  finding_state: {
    label: 'Changed the state of a finding',
    // A scan sets `regressed` by itself, and moves updated_at of each finding that it sees again.
    used: () => sql`
      select user_id, case when status = 'verified' then last_verified_at else updated_at end as at
      from findings where status in ('fixed_pending', 'verified', 'ignored')`,
  },
  share: {
    label: 'Shared a report',
    used: (since) => sql`${events(since, 'share_link_copied')}
      union all select user_id, shared_at from domains where shared_at is not null`,
  },
  pdf: { label: 'Downloaded a PDF', used: (since) => events(since, 'pdf_downloaded') },
  agent_connected: { label: 'Connected an agent', used: firstAgents },
  agent_loaded: {
    label: 'An agent loaded the tools (first time)',
    used: (since) => events(since, 'mcp_tools_listed'),
  },
  agent_used: {
    label: 'An agent called a tool',
    used: (since) =>
      sql`${events(since, 'mcp_tool_call')} union all ${apiCalls(since, IS_AGENT_CALL)}`,
  },
  wordpress: {
    label: 'Used the WordPress plugin',
    used: (since) => apiCalls(since, IS_WORDPRESS_CALL),
  },
  api: { label: 'Used the API', used: (since) => apiCalls(since, IS_OTHER_CALL) },
  scheduled: {
    label: 'Set up a scheduled scan',
    used: () => sql`select user_id, created_at as at from scheduled_scans`,
  },
  search_console: {
    label: 'Connected Search Console',
    used: (since) => events(since, 'search_console_connected'),
  },
  cloudflare: {
    label: 'Connected Cloudflare',
    used: (since) => events(since, 'cloudflare_connected'),
  },
  ai_visibility: {
    label: 'Started AI visibility tracking',
    used: (since) => events(since, 'ai_tracking_activated'),
  },
  upgrade_prompt: {
    label: 'Saw an upgrade prompt',
    used: (since) =>
      events(
        since,
        'upgrade_prompt_shown',
        // The names from before 2027.
        'ai_visibility_upgrade_prompt_seen',
        'search_console_upgrade_prompt_seen',
        'ai_bots_upgrade_prompt_seen',
      ),
  },
  checkout: { label: 'Started a checkout', used: (since) => events(since, 'checkout_started') },
};

export const isFeature = (id: string): boolean => Object.hasOwn(FEATURES, id);

/** How many accounts used each feature in a period. */
export async function getFeatureUse(
  period: Period,
  origin: Origin | null = null,
): Promise<FeatureRow[]> {
  const isCustomer = await notOurs(origin);
  const counts = await rowsOf<Omit<FeatureRow, 'label'>>(sql`
    select id, count(distinct user_id)::int as accounts
    from (${sql.join(
      Object.entries(FEATURES).map(
        ([id, { used }]) =>
          sql`select ${id}::text as id, user_id, at from (${used(period.since)}) used`,
      ),
      sql` union all `,
    )}) features
    where ${inPeriod(sql`at`, period)} and ${isCustomer(sql`user_id`)}
    group by id`);
  return Object.entries(FEATURES).map(([id, { label }]) => ({
    id,
    label,
    accounts: counts.find((count) => count.id === id)?.accounts ?? 0,
  }));
}

interface PlanCounts {
  customers: number;
  trials: number;
  cancelScheduled: number;
  started: number;
  trialsEndedUnpaid: number;
  customersEnded: number;
  deleted: number;
  becameThisMonth: number;
  endedThisMonth: number;
}

/** The customers, the trials and who left. A deleted account counts too: its rows stay. */
export async function getPlansView(
  period: Period,
  origin: Origin | null = null,
): Promise<PlansView> {
  const isCustomer = await notOurs(origin);
  const now = new Date();
  const month = at(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)));
  const recent = inPeriod(sql`created_at`, period);
  // The source of a deleted account is not known.
  const isDeleted = origin === null ? sql`user_id is null` : sql`false`;
  const known = sql`not internal and (${isDeleted} or ${isCustomer(sql`user_id`)})`;
  // The plan of a deleted account is in its last row.
  const [[counts], reasons, rows] = await Promise.all([
    rowsOf<PlanCounts>(sql`
      with history as (select * from account_history where kind <> 'signup' and ${known}),
      accounts as (
        select u.trial_ends_at,
          exists (select 1 from history h where h.user_id = u.id and h.kind = 'first_payment') as has_paid,
          (select h.kind from history h
            where h.user_id = u.id and h.kind in ('cancel_scheduled', 'cancel_undone', 'plan_changed')
            order by h.created_at desc, h.id desc limit 1) = 'cancel_scheduled' as is_cancelled
        from users u where ${isPaid(sql`u.plan`)} and ${isCustomer(sql`u.id`)}
      ),
      -- A customer who left and pays again has no second first_payment.
      returned as (
        select 1 from history h
        where h.kind = 'plan_changed' and h.from_plan = 'free' and h.created_at >= ${month}
          and exists (
            select 1 from history e where e.user_id = h.user_id and e.id < h.id
              and e.kind = 'plan_changed' and e.to_plan = 'free' and e.paid)
      )
      select
        (select count(*) from accounts where has_paid)::int as customers,
        (select count(*) from accounts where not has_paid and trial_ends_at > now())::int as trials,
        (select count(*) from accounts where is_cancelled)::int as "cancelScheduled",
        count(*) filter (where ${recent} and kind = 'plan_changed' and from_plan = 'free')::int
          as started,
        count(*) filter (where ${recent} and ${PLAN_ENDED} and paid is not true)::int
          as "trialsEndedUnpaid",
        count(*) filter (where ${recent} and ${PLAN_ENDED} and paid)::int as "customersEnded",
        count(*) filter (where ${recent} and kind = 'deleted')::int as deleted,
        (count(*) filter (where created_at >= ${month} and kind = 'first_payment')
          + (select count(*) from returned))::int as "becameThisMonth",
        count(*) filter (where created_at >= ${month} and ${PLAN_ENDED} and paid)::int as "endedThisMonth"
      from history`),
    rowsOf<PlansView['reasons'][number]>(sql`
      select detail as reason, count(*)::int as count from account_history
      where kind = 'cancel_scheduled' and detail is not null and ${recent} and ${known}
      group by detail order by count desc, detail`),
    rowsOf<Omit<PlansView['rows'][number], 'at'> & { at: number }>(sql`
      select ${ms(sql`created_at`)} as at, kind, from_plan as "fromPlan", to_plan as "toPlan",
        detail, user_id as "userId"
      from account_history where kind <> 'signup' and ${recent} and ${known}
      order by created_at desc, id desc limit ${PLAN_ROWS}`),
  ]);
  const { customers, trials, cancelScheduled, becameThisMonth, endedThisMonth } = counts;
  const { started, trialsEndedUnpaid, customersEnded, deleted } = counts;
  return {
    now: { customers, trials, cancelScheduled },
    period: { started, trialsEndedUnpaid, customersEnded, deleted },
    customersAtMonthStart: Math.max(0, customers - becameThisMonth + endedThisMonth),
    customersEndedThisMonth: endedThisMonth,
    reasons,
    rows: rows.map((row) => ({ ...row, at: new Date(row.at).toISOString() })),
  };
}

/** The accounts that used a feature, as getFeatureUse counts them: also without a sign-up row. */
function featureUsers(id: string, period: Period): SQL {
  return sql`
    select id, id as user_id, created_at from users
    where id in (
      select user_id from (${FEATURES[id].used(period.since)}) used where ${inPeriod(sql`at`, period)}
    )`;
}

/** The accounts behind a number, the newest first. A deleted account has no row. */
export async function getAccounts(
  filter: AccountFilter,
  period: Period,
  origin: Origin | null = null,
): Promise<AccountRow[]> {
  const start = filter.week ? Date.parse(`${filter.week}T00:00:00Z`) : 0;
  const starts = filter.feature ? featureUsers(filter.feature, period) : signups(period);
  const accounts = ofOrigin(await readAccounts(starts), origin)
    .filter(
      (account) =>
        account.id !== null &&
        (!filter.week || weekStart(account.signedUp) === start) &&
        (filter.activated === undefined || isActivated(account) === filter.activated),
    )
    .slice(0, MAX_ACCOUNTS);
  if (accounts.length === 0) return [];
  const ids = accounts.map((account) => account.id);
  const seen = await rowsOf<{ userId: string; channel: Channel; at: number }>(sql`
    select user_id as "userId", channel, ${ms(sql`max(at)`)} as at
    from (${activity(daysAgo(ALL_EVENTS_DAYS))}) activity
    where user_id = any(${sql.param(ids)}::uuid[])
    group by user_id, channel order by channel desc`);
  return accounts.map((account) => {
    const own = seen.filter((row) => row.userId === account.id);
    return {
      id: account.id as string,
      email: account.email as string,
      plan: account.plan as string,
      createdAt: new Date(account.signedUp).toISOString(),
      activated: isActivated(account),
      origin: originOf(account),
      lastActiveAt: own.length
        ? new Date(Math.max(...own.map((row) => row.at))).toISOString()
        : null,
      channels: own.map((row) => row.channel),
    };
  });
}
