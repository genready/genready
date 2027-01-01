import { sql, type SQL } from 'drizzle-orm';
import { internalSites, internalUserIds } from './internalAccounts';

/** Whose numbers the admin page shows. */
export type Who = 'people' | 'all';

/** Real users unless the page asks for everyone. */
export const whoOf = (value: unknown): Who => (value === 'all' ? 'all' : 'people');

export interface UserScope {
  /** `userId` is a column of an account. */
  account(userId: SQL): SQL;
  /** A row of analysis_reports. */
  scan(columns: { userId: SQL; createdAt: SQL; url: SQL }): SQL;
}

const EVERYONE: UserScope = { account: () => sql`true`, scan: () => sql`true` };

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
 */
export async function userScope(who: Who): Promise<UserScope> {
  if (who === 'all') return EVERYONE;
  const ours = sql.param(await internalUserIds());
  const sites = internalSites();
  const isOurSite = (url: SQL) => sql`exists (
    select 1 from unnest(${sql.param(sites)}::text[]) site
    where ${hostOf(url)} = site or right(${hostOf(url)}, length(site) + 1) = '.' || site)`;
  const account = (userId: SQL) => sql`${userId} <> all(${ours}::uuid[])`;
  return {
    account,
    scan: ({ userId, createdAt, url }) => sql`case
      when ${isOurSite(url)} then false
      when ${userId} is not null then ${account(userId)}
      else coalesce((
        select e.traffic from app_events e
        where e.event_type = 'scan_started' and e.user_id is null
          and e.created_at >= ${createdAt} and e.created_at < ${createdAt} + interval '10 seconds'
        order by e.created_at limit 1
      ), 'person') not in ('bot', 'internal') end`,
  };
}
