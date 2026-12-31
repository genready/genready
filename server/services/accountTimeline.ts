import { sql, type SQL } from 'drizzle-orm';
import { appRouteOf } from '@shared/appRoutes';
import { db } from '../db';
import { apiRouteName } from './apiRouteName';
import { knownClient } from './oauth/knownClient';

/**
 * What one account did, for a person who reads why it stopped. It has names,
 * routes and states only: never a scanned address, a search text, the text of
 * an error, an IP address or a user agent.
 */
export interface TimelineItem {
  at: string;
  kind: 'event' | 'history' | 'scan' | 'api';
  name: string;
  detail: string | null;
}

const MAX_ITEMS = 500;

/** Not what a person did, or with a text of its own. The first agent has its own item. */
const LEFT_OUT = [
  'api_request',
  'client_error',
  'server_error',
  'agent_connected',
  'visitor_active',
];

/** The one field of an event that the timeline shows. Another event shows only its name. */
const DETAIL = sql`case event_type
  when 'page_view' then event_data->>'path'
  when 'report_tab_viewed' then event_data->>'tab'
  when 'mcp_tool_call' then (event_data->>'tool')
    || case when event_data->>'ok' = 'false' then ', failed' else '' end
  when 'upgrade_prompt_shown' then event_data->>'feature'
  when 'fix_taken' then event_data->>'kind'
  when 'share_link_copied' then event_data->>'kind'
  when 'pdf_downloaded' then event_data->>'kind'
  when 'scan_started' then event_data->>'page'
  when 'checkout_started' then event_data->>'plan'
end`;

interface Row {
  at: string | Date;
  name: string;
  detail: string | null;
}

const items = async (kind: TimelineItem['kind'], query: SQL): Promise<TimelineItem[]> =>
  ((await db.execute(query)).rows as unknown as Row[]).map(({ at, name, detail }) => ({
    at: new Date(at).toISOString(),
    kind,
    name,
    detail,
  }));

/** The first connection, from its event or, before that event existed, from its grant. */
async function firstAgent(userId: string): Promise<TimelineItem[]> {
  const found = await items(
    'event',
    sql`
      select created_at as at, 'agent_connected' as name, event_data->>'client' as detail
      from app_events
      where user_id = ${userId} and event_type = 'agent_connected'
      union all
      select created_at, 'agent_connected', client_name
      from oauth_tokens where user_id = ${userId} and domain_id is null
      order by at limit 1`,
  );
  // The name of a grant comes from the agent, so only a name that we know shows.
  return found.map((item) => ({ ...item, detail: knownClient(item.detail) }));
}

/** A page that does not exist has the text that the person typed. */
const pageName = (path: string | null) =>
  path === null || appRouteOf(path) ? path : 'unknown page';

/** The newest first. An unknown account has no items. */
export async function getAccountTimeline(userId: string, limit = 200): Promise<TimelineItem[]> {
  const count = Math.min(limit, MAX_ITEMS);
  const newest = sql`order by at desc limit ${count}`;
  const lists = await Promise.all([
    firstAgent(userId),
    items(
      'event',
      sql`
        select created_at as at, event_type as name, ${DETAIL} as detail
        from app_events
        where user_id = ${userId} and event_type <> all(${sql.param(LEFT_OUT)}::text[])
        ${newest}`,
    ),
    items(
      'history',
      sql`
        select created_at as at, kind as name,
          case when kind = 'plan_changed' then coalesce(from_plan, 'none') || ' to ' || coalesce(to_plan, 'none')
            else detail end as detail
        from account_history where user_id = ${userId}
        ${newest}`,
    ),
    items(
      'scan',
      sql`
        select created_at as at, 'page_scan' as name, status as detail
        from analysis_reports r
        where user_id = ${userId}
          and not exists (select 1 from site_analysis_pages p where p.analysis_report_id = r.id)
        union all
        select created_at, 'site_scan', status from site_analyses where user_id = ${userId}
        ${newest}`,
    ),
    items(
      'api',
      sql`
        select created_at as at, method as name, endpoint as detail
        from api_usage_log where user_id = ${userId}
        ${newest}`,
    ).then((calls) => calls.map((call) => ({ ...call, detail: apiRouteName(call.detail ?? '') }))),
  ]);
  return lists
    .flat()
    .map((item) => (item.name === 'page_view' ? { ...item, detail: pageName(item.detail) } : item))
    .sort((a, b) => b.at.localeCompare(a.at))
    .slice(0, count);
}
