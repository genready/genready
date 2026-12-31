/**
 * Gives each account the rows of account_history from before the table: the
 * sign-up, and for a paid plan its start and the first payment. An account that
 * has the row already gets no second one.
 *
 *   S="npx tsx --env-file=.env scripts/backfill-account-history.ts"
 *   $S            prints the count for each kind and writes nothing
 *   $S --write    writes the rows
 *
 * Compare the first payments with Polar: a plan that an admin gave away looks
 * the same as a paid one.
 */
import { realpathSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { desc, eq, inArray } from 'drizzle-orm';
import { accountHistory, appEvents } from '@shared/schemas/analytics';
import { users } from '@shared/schemas/auth';

const WRITE = 500;

type Counts = Record<'signup' | 'plan_changed' | 'first_payment', number>;
type Row = typeof accountHistory.$inferInsert;

export async function backfillAccountHistory({
  write,
  onlyUsers,
}: {
  write: boolean;
  /** Tests only. */
  onlyUsers?: string[];
}): Promise<Counts> {
  // Loaded here, so that an import of this file does not open a database.
  const { db } = await import('../server/db');
  const { fullDays, isPaidPlan } = await import('../server/services/accountHistory');
  const { internalUserIds } = await import('../server/services/internalAccounts');

  const [accounts, known, starts, ours] = await Promise.all([
    db
      .select({
        id: users.id,
        plan: users.plan,
        createdVia: users.createdVia,
        googleId: users.googleId,
        trialEndsAt: users.trialEndsAt,
        createdAt: users.createdAt,
        updatedAt: users.updatedAt,
      })
      .from(users)
      .where(onlyUsers && inArray(users.id, onlyUsers)),
    db.select({ userId: accountHistory.userId, kind: accountHistory.kind }).from(accountHistory),
    db
      .select({ userId: appEvents.userId, at: appEvents.createdAt })
      .from(appEvents)
      .where(eq(appEvents.eventType, 'plan_started'))
      .orderBy(desc(appEvents.createdAt)),
    internalUserIds(),
  ]);
  const has = new Set(known.map((row) => `${row.userId} ${row.kind}`));
  const now = new Date();

  const rows = accounts.flatMap((user): Row[] => {
    const row = (kind: keyof Counts, createdAt: Date, more: Partial<Row> = {}): Row[] =>
      has.has(`${user.id} ${kind}`)
        ? []
        : [
            {
              userId: user.id,
              kind,
              createdAt,
              accountAgeDays: fullDays(user.createdAt, createdAt),
              internal: ours.includes(user.id),
              ...more,
            },
          ];
    const method =
      user.createdVia === 'wordpress' ? 'wordpress' : user.googleId ? 'google' : 'password';
    const signup = row('signup', user.createdAt, { detail: method });
    if (!isPaidPlan(user.plan) || has.has(`${user.id} plan_changed`)) return signup;

    const started = starts.find((event) => event.userId === user.id)?.at ?? user.updatedAt;
    const trial = user.trialEndsAt !== null && user.trialEndsAt > now;
    return [
      ...signup,
      ...row('plan_changed', started, {
        fromPlan: 'free',
        toPlan: user.plan,
        trial,
        paid: false,
        detail: 'backfill',
      }),
      ...(trial ? [] : row('first_payment', started)),
    ];
  });

  if (write) {
    for (let i = 0; i < rows.length; i += WRITE) {
      await db.insert(accountHistory).values(rows.slice(i, i + WRITE));
    }
  }
  const countOf = (kind: keyof Counts) => rows.filter((row) => row.kind === kind).length;
  return {
    signup: countOf('signup'),
    plan_changed: countOf('plan_changed'),
    first_payment: countOf('first_payment'),
  };
}

async function main(): Promise<void> {
  const write = process.argv.includes('--write');
  if (!process.env.INTERNAL_ACCOUNTS) {
    console.log('INTERNAL_ACCOUNTS is empty: only admins and the plan "internal" are our own.');
  }
  console.table(await backfillAccountHistory({ write }));
  console.log(write ? 'The rows are written.' : 'Nothing is written. Use --write to write them.');
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  main()
    .then(() => process.exit(0))
    .catch((err) => {
      console.error('Failed:', (err as Error)?.name);
      process.exit(1);
    });
}
