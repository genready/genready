import { sql, type SQL } from 'drizzle-orm';
import type { Origin } from '@shared/accountOrigins';
import { startedAt } from './accountInsights';
import { internalSites, internalUserIds } from './internalAccounts';

/** Whose numbers the admin page shows. */
export type Who = 'people' | 'all';

/** Real users unless the page asks for everyone. */
export const whoOf = (value: unknown): Who => (value === 'all' ? 'all' : 'people');

export interface UserScope {
  /** `userId` is a column of an account. */
  account(userId: SQL): SQL;
  /** `row` is the name of analysis_reports in the query. */
  scan(row: SQL): SQL;
}

/** The host of an address, without `www.` and without a port. */
export const hostOf = (url: SQL): SQL =>
  sql`lower(substring(${url} from '^(?:https?://)?(?:[wW]{3}[.])?([^/:?#]+)'))`;

/**
 * The conditions for the rows of real users.
 *
 * A scan without an account has no label of its own. The server stores the
 * event `scan_started` directly after the scan, so the first event in the next
 * seconds says who started it. A scan without such an event counts.
 *
 * A scan of a site of the team counts for nobody, also without an account.
 *
 * With an origin: only the accounts that started there, with all their scans.
 * A scan without an account is one of the website or of the WordPress plugin.
 */
export async function userScope(who: Who, origin: Origin | null = null): Promise<UserScope> {
  const real = await realUsers(who);
  if (origin === null) return real;
  const isFrom = await startedAt(origin);
  const isNobodys = (row: SQL) => {
    const isPlugin = sql`coalesce(${row}.final_scores->>'source', '') = 'wordpress'`;
    if (origin === 'wordpress') return isPlugin;
    return origin === 'web' ? sql`not ${isPlugin}` : sql`false`;
  };
  return {
    account: (userId) => sql`(${real.account(userId)} and ${isFrom(userId)})`,
    scan: (row) => sql`(${real.scan(row)} and case when ${row}.user_id is null
      then ${isNobodys(row)} else ${isFrom(sql`${row}.user_id`)} end)`,
  };
}

async function realUsers(who: Who): Promise<UserScope> {
  if (who === 'all') return { account: () => sql`true`, scan: () => sql`true` };
  const ours = sql.param(await internalUserIds());
  const sites = internalSites();
  const isOurSite = (url: SQL) => sql`exists (
    select 1 from unnest(${sql.param(sites)}::text[]) site
    where ${hostOf(url)} = site or right(${hostOf(url)}, length(site) + 1) = '.' || site)`;
  const account = (userId: SQL) => sql`${userId} <> all(${ours}::uuid[])`;
  return {
    account,
    scan: (row) => sql`case
      when ${isOurSite(sql`${row}.url`)} then false
      when ${row}.user_id is not null then ${account(sql`${row}.user_id`)}
      else coalesce((
        select e.traffic from app_events e
        where e.event_type = 'scan_started' and e.user_id is null
          and e.created_at >= ${row}.created_at and e.created_at < ${row}.created_at + interval '10 seconds'
        order by e.created_at limit 1
      ), 'person') not in ('bot', 'internal') end`,
  };
}
