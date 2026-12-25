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
import { isSignupSwitchOn } from './mode';

export const SIGNUP_CLOSED = {
  code: 'SIGNUP_CLOSED',
  message: 'Sign-up is closed on this server. Ask its owner for access.',
} as const;

export class SignupClosedError extends Error {
  constructor() {
    super(SIGNUP_CLOSED.message);
    this.name = 'SignupClosedError';
  }
}

export function refuseSignup(res: Response): void {
  res.status(403).json(SIGNUP_CLOSED);
}

/** The same answer for a browser that comes back from Google: it shows no JSON. */
export function refuseSignupPage(res: Response): void {
  res
    .status(403)
    .type('html')
    .send(
      '<!doctype html><html lang="en"><head><meta charset="utf-8">' +
        '<meta name="viewport" content="width=device-width,initial-scale=1">' +
        '<title>Sign-up is closed</title></head><body>' +
        `<p>${SIGNUP_CLOSED.message}</p><p><a href="/auth/login">Back to sign-in</a></p>` +
        '</body></html>',
    );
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
