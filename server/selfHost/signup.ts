/**
 * Who can create an account in a self-hosted copy: the first person, who
 * becomes the admin, and after that nobody, unless SIGNUP_OPEN is 1. The cloud
 * uses nothing of this. No database import here, because the authentication
 * code imports this file: the callers bring the connection.
 */
import type { Response } from 'express';
import { sql } from 'drizzle-orm';
import { users, type User } from '@shared/schemas/auth';
import type { db } from '../db';
import type { DbExecutor } from '../dbExecutor';
import { isSignupSwitchOn, readSignupOpen } from './mode';

export const SIGNUP_CLOSED = {
  code: 'SIGNUP_CLOSED',
  message: 'Sign-up is closed on this server. Ask its owner for access.',
} as const;

/**
 * Why nobody can delete the admin account: then nobody manages the copy, and
 * without any account the next visitor is the first person.
 */
export const ADMIN_STAYS_MESSAGE =
  'This account manages this server, so it cannot be deleted. Without it, a stranger could sign up and become the admin. To remove everything, delete the database.';

export class SignupClosedError extends Error {
  constructor() {
    super(SIGNUP_CLOSED.message);
    this.name = 'SignupClosedError';
  }
}

export function refuseSignup(res: Response): void {
  res.status(403).json(SIGNUP_CLOSED);
}

/** Answers a request to sign up that cannot go on. False when it can. */
export async function refusedSignup(res: Response): Promise<boolean> {
  try {
    if (await readSignupOpen()) return false;
    refuseSignup(res);
  } catch (err) {
    console.error('Could not check if sign-up is open:', (err as Error)?.name);
    res.status(503).json({
      code: 'DATABASE_UNAVAILABLE',
      message: 'This server cannot read its database. Try again in a minute.',
    });
  }
  return true;
}

const GOOGLE_REFUSALS: Record<string, { title: string; text: string }> = {
  signup_closed: { title: 'Sign-up is closed', text: SIGNUP_CLOSED.message },
  use_password: { title: 'Use your password', text: 'Sign in with your password.' },
};

/**
 * Answers a browser that comes back from Google, which shows no JSON. False
 * for a reason that has no page here. `reason` is a kind of GoogleSignIn.
 */
export function refusedGoogle(res: Response, reason: string | undefined): boolean {
  const refusal = GOOGLE_REFUSALS[reason ?? ''];
  if (!refusal) return false;
  res
    .status(403)
    .type('html')
    .send(
      '<!doctype html><html lang="en"><head><meta charset="utf-8">' +
        '<meta name="viewport" content="width=device-width,initial-scale=1">' +
        `<title>${refusal.title}</title></head><body>` +
        `<p>${refusal.text}</p><p><a href="/auth/login">Back to sign-in</a></p>` +
        '</body></html>',
    );
  return true;
}

type Queryable = Pick<DbExecutor, 'execute'>;

/**
 * True when someone can sign in here. GenReady itself makes no user rows, but
 * a row that has no password and no Google account must not keep the owner out.
 */
export async function hasAccount(client: Queryable): Promise<boolean> {
  const { rows } = await client.execute(
    sql`SELECT EXISTS (SELECT 1 FROM ${users} WHERE ${users.password} IS NOT NULL OR ${users.googleId} IS NOT NULL) AS found`,
  );
  return rows[0]?.found !== false;
}

/**
 * Decides if one more account may be made. Call it in the transaction that
 * inserts the user, as its first query and with read committed: the lock then
 * makes the next sign-up wait until this one is saved, and see it.
 */
export async function admitSignup(client: Queryable): Promise<'first' | 'open' | 'closed'> {
  await client.execute(sql`SELECT pg_advisory_xact_lock(hashtext('genready_selfhost_signup'))`);
  if (!(await hasAccount(client))) return 'first';
  return isSignupSwitchOn() ? 'open' : 'closed';
}

/** Makes a user of a self-hosted copy, or throws SignupClosedError. */
export async function insertSelfHostUser(
  database: Pick<typeof db, 'transaction'>,
  values: typeof users.$inferInsert,
): Promise<User> {
  return database.transaction(
    async (tx) => {
      const admitted = await admitSignup(tx);
      if (admitted === 'closed') throw new SignupClosedError();
      const role = admitted === 'first' ? 'admin' : 'user';
      const [user] = await tx
        .insert(users)
        .values({ ...values, role })
        .returning();
      return user;
    },
    { isolationLevel: 'read committed' },
  );
}
