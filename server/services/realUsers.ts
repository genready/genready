import { sql, type SQL } from 'drizzle-orm';
import { internalUserIds } from './internalAccounts';

/** Whose numbers the admin page shows. */
export type Who = 'people' | 'all';

/** Real users unless the page asks for everyone. */
export const whoOf = (value: unknown): Who => (value === 'all' ? 'all' : 'people');

export interface UserScope {
  /** `userId` is a column of an account. */
  account(userId: SQL): SQL;
  /** A row of analysis_reports. */
  scan(columns: { userId: SQL; createdAt: SQL }): SQL;
}

const EVERYONE: UserScope = { account: () => sql`true`, scan: () => sql`true` };

/**
 * The conditions for the rows of real users.
 *
 * A scan without an account has no label of its own. The server stores the
 * event `scan_started` directly after the scan, so the first event in the next
 * seconds says who started it. A scan without such an event counts.
 */
export async function userScope(who: Who): Promise<UserScope> {
  if (who === 'all') return EVERYONE;
  const ours = sql.param(await internalUserIds());
  const account = (userId: SQL) => sql`${userId} <> all(${ours}::uuid[])`;
  return {
    account,
    scan: ({ userId, createdAt }) => sql`case
      when ${userId} is not null then ${account(userId)}
      else coalesce((
        select e.traffic from app_events e
        where e.event_type = 'scan_started' and e.user_id is null
          and e.created_at >= ${createdAt} and e.created_at < ${createdAt} + interval '10 seconds'
        order by e.created_at limit 1
      ), 'person') not in ('bot', 'internal') end`,
  };
}
