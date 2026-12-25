import { createHash, randomBytes } from 'node:crypto';
import bcrypt from 'bcrypt';
import { and, eq, gt, isNull } from 'drizzle-orm';
import type { PoolClient } from '../dbTypes';
import { users, normalizeUsername, type User } from '@shared/schemas/auth';
import { accountInvites, clients } from '@shared/schemas/agency';
import {
  CLIENT_USERS_PER_CLIENT,
  INVITE_DAYS,
  isAgencyPlan,
  type AgencyCode,
  type MemberRole,
} from '@shared/ee/agency';
import { getPlanLimits } from '@shared/plans';
import { marketingConsentColumns } from '@shared/marketingConsent';
import { db, pool } from '../db';
import { storage } from '../storage';
import { isSelfHosted } from '../selfHost/mode';
import { resolveEffectivePlan } from '../selfHost/plan';
import { SignupClosedError } from '../selfHost/signup';
import { inTransaction } from '../services/aiTracking/transaction';
import { checkRenewingSubscription } from '../services/accountDeletion';
import { agencyName } from '../utils/pdfBranding';
import { findUserByEmailAnyCase } from '../repositories/userClaims';
import { AgencyError, ClientNotFoundError } from './errors';
import { fitSeats, lockSeats, reportFit, type Fitted } from './seats';

const DAY_MS = 86_400_000;
const UNIQUE_VIOLATION = '23505';

/** A pool or a pool client: the reads below run on either. */
interface Queryable {
  query: PoolClient['query'];
}

/** A new random token for an invite link: 32 random bytes, url-safe. The email holds it, nothing else. */
export function newInviteToken(): string {
  return randomBytes(32).toString('base64url');
}

/** The sha256 hex of a token. Only this is stored. */
export function hashInviteToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

/** Trim and lower case: the form in which an invite email is stored and compared. */
export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

function pgCode(err: unknown): unknown {
  const e = err as { code?: unknown; cause?: { code?: unknown } } | null;
  return e?.code ?? e?.cause?.code;
}

/** The facts that decide an accept. Everything is read, nothing is guessed. */
export interface AcceptFacts {
  invite: { email: string; role: MemberRole } | null;
  userEmail: string;
  ownerPlan: string;
  /** The inviting owner is a member or client user of another team. Teams do not nest. */
  ownerInTeam: boolean;
  inTeam: boolean;
  ownsTeam: boolean;
  liveSites: number;
  paid: boolean;
  /** A seat (member) or a client login (client) is free. */
  free: boolean;
}

/** Why an accept is refused, or null. Pure. The order is the order of the answers. */
export function acceptRefusal(f: AcceptFacts): AgencyCode | null {
  if (!f.invite) return 'INVITE_NOT_FOUND';
  if (normalizeEmail(f.userEmail) !== normalizeEmail(f.invite.email))
    return 'INVITE_EMAIL_MISMATCH';
  if (!isAgencyPlan(f.ownerPlan) || f.ownerInTeam) return 'INVITE_OFF';
  if (f.inTeam) return 'ALREADY_IN_TEAM';
  if (f.ownsTeam) return 'OWNS_A_TEAM';
  if (f.liveSites > 0) return 'HAS_SITES';
  if (f.paid) return 'HAS_PAID_PLAN';
  if (!f.free) return f.invite.role === 'client' ? 'CLIENT_USER_LIMIT' : 'NO_FREE_SEAT';
  return null;
}

/**
 * The end of a transaction under the seat lock. A refusal is returned, not
 * thrown, so the seat fit before it commits: a paused member who got a free
 * seat keeps it. The caller reports the fit after the commit, then throws.
 */
type Locked<T> = { fitted: Fitted | null } & (
  { refused: AgencyCode } | { refused: null; value: T }
);

/** Fit the seats of the owner inside the locked transaction. Only a member seat needs it. */
async function fitForMember(
  client: PoolClient,
  ownerId: string,
  role: MemberRole,
  now: Date,
): Promise<Fitted | null> {
  return role === 'member' ? fitSeats(client, ownerId, now) : null;
}

/** Report the fit (after the commit), then throw the refusal or return the value. */
async function settle<T>(ownerId: string, out: Locked<T>): Promise<T> {
  if (out.fitted) await reportFit(ownerId, out.fitted);
  if (out.refused) throw new AgencyError(out.refused);
  return out.value;
}

interface OwnerRow {
  id: string;
  email: string;
  plan: string | null;
  role: string | null;
}

async function readOwner(q: Queryable, ownerId: string): Promise<OwnerRow | undefined> {
  const { rows } = await q.query<OwnerRow>(
    'SELECT id, email, plan, role FROM users WHERE id = $1',
    [ownerId],
  );
  return rows[0];
}

/**
 * Whether the account has room for one more, not counting the open invite of
 * `exceptEmail` (that invite is the one that asks). A member takes a seat: the
 * owner, the active members and the open member invites. A client login takes
 * one of the logins of its client, open invites included.
 */
async function hasRoom(
  q: Queryable,
  owner: OwnerRow,
  role: MemberRole,
  clientId: string | null,
  exceptEmail: string,
  now: Date,
): Promise<boolean> {
  if (role === 'client') {
    const { rows } = await q.query<{ used: string }>(
      `SELECT (SELECT count(*) FROM account_members WHERE client_id = $1)
            + (SELECT count(*) FROM account_invites
                WHERE client_id = $1 AND accepted_at IS NULL AND expires_at > $2 AND email <> $3) AS used`,
      [clientId, now, exceptEmail],
    );
    return Number(rows[0].used) < CLIENT_USERS_PER_CLIENT;
  }
  const seats = getPlanLimits(resolveEffectivePlan(owner.plan, owner.role ?? undefined)).seats;
  const { rows } = await q.query<{ used: string }>(
    `SELECT 1
          + (SELECT count(*) FROM account_members
              WHERE owner_id = $1 AND role = 'member' AND suspended_at IS NULL)
          + (SELECT count(*) FROM account_invites
              WHERE owner_id = $1 AND role = 'member' AND accepted_at IS NULL
                AND expires_at > $2 AND email <> $3) AS used`,
    [owner.id, now, exceptEmail],
  );
  return Number(rows[0].used) < seats;
}

/** A client invite is off when the owner has no Agency plan (a member invite meets the seat count instead). */
function clientInviteOff(owner: OwnerRow, role: MemberRole): boolean {
  return (
    role === 'client' && !isAgencyPlan(resolveEffectivePlan(owner.plan, owner.role ?? undefined))
  );
}

/** Limits cancel and resend to the client invites of one client. A route of one client passes it. */
export interface InviteScope {
  role: 'client';
  clientId: string;
}

interface CreateInviteInput {
  ownerId: string;
  invitedBy: string;
  email: string;
  role: MemberRole;
  clientId: string | null;
  now: Date;
}

/**
 * Store an invite and return its id and the token (the caller emails it; the
 * database holds only the hash). One transaction under the seat lock. An
 * unaccepted invite of the same (owner, email) is replaced, also an expired one.
 * A member invite fits the seats first, so a free seat goes to a paused member
 * before it goes to a new invite.
 */
export async function createInvite(
  input: CreateInviteInput,
): Promise<{ inviteId: string; token: string }> {
  const email = normalizeEmail(input.email);
  const token = newInviteToken();
  const expiresAt = new Date(input.now.getTime() + INVITE_DAYS * DAY_MS);

  const locked = await inTransaction(async (client): Promise<Locked<string>> => {
    await lockSeats(client, input.ownerId);
    const owner = await readOwner(client, input.ownerId);
    if (!owner || clientInviteOff(owner, input.role)) throw new AgencyError('INVITE_OFF');

    if (normalizeEmail(owner.email) === email) throw new AgencyError('ALREADY_IN_TEAM');
    const inTeam = await client.query(
      `SELECT 1 FROM account_members m JOIN users u ON u.id = m.user_id
        WHERE m.owner_id = $1 AND lower(u.email) = $2`,
      [input.ownerId, email],
    );
    if (inTeam.rows.length > 0) throw new AgencyError('ALREADY_IN_TEAM');

    if (input.role === 'client') {
      const own = await client.query('SELECT 1 FROM clients WHERE id = $1 AND owner_id = $2', [
        input.clientId,
        input.ownerId,
      ]);
      // The route checked the client. It can be gone since: the answer is 404, not 500.
      if (own.rows.length === 0) throw new ClientNotFoundError();
    } else if (input.clientId !== null) {
      throw new Error('A member invite has no client');
    }

    // A new invite refreshes an open invite of the same role and client. It
    // never turns one into another: a member could else move an owner's seat
    // invite into a client login, or a login of one client to another.
    // The uuid compare runs in SQL, so the letter case of the id sent by the caller does not matter.
    const other = await client.query(
      `SELECT 1 FROM account_invites
        WHERE owner_id = $1 AND email = $2 AND accepted_at IS NULL AND expires_at > $3
          AND (role <> $4 OR client_id IS DISTINCT FROM $5::uuid)
        LIMIT 1`,
      [input.ownerId, email, input.now, input.role, input.clientId],
    );
    if (other.rows.length > 0) throw new AgencyError('ALREADY_INVITED');

    const fitted = await fitForMember(client, input.ownerId, input.role, input.now);
    if (!(await hasRoom(client, owner, input.role, input.clientId, email, input.now))) {
      return {
        fitted,
        refused: input.role === 'client' ? 'CLIENT_USER_LIMIT' : 'NO_FREE_SEAT',
      };
    }

    const { rows } = await client.query<{ id: string }>(
      `INSERT INTO account_invites (owner_id, email, role, client_id, token_hash, invited_by, expires_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       ON CONFLICT (owner_id, email) WHERE accepted_at IS NULL DO UPDATE
         SET role = EXCLUDED.role, client_id = EXCLUDED.client_id, token_hash = EXCLUDED.token_hash,
             invited_by = EXCLUDED.invited_by, expires_at = EXCLUDED.expires_at, created_at = NOW()
       RETURNING id`,
      [
        input.ownerId,
        email,
        input.role,
        input.clientId,
        hashInviteToken(token),
        input.invitedBy,
        expiresAt,
      ],
    );
    return { fitted, refused: null, value: rows[0].id };
  });

  return { inviteId: await settle(input.ownerId, locked), token };
}

export interface InvitePreview {
  id: string;
  ownerId: string;
  email: string;
  role: MemberRole;
  clientId: string | null;
  clientName: string | null;
  agencyName: string;
  userExists: boolean;
}

/** The open invite of a token, or null for an unknown, expired or used one. No secret leaves. */
export async function readInvite(token: string, now: Date): Promise<InvitePreview | null> {
  const [row] = await db
    .select({
      id: accountInvites.id,
      ownerId: accountInvites.ownerId,
      email: accountInvites.email,
      role: accountInvites.role,
      clientId: accountInvites.clientId,
      clientName: clients.name,
      brandName: users.brandName,
      ownerName: users.name,
    })
    .from(accountInvites)
    .innerJoin(users, eq(users.id, accountInvites.ownerId))
    .leftJoin(clients, eq(clients.id, accountInvites.clientId))
    .where(
      and(
        eq(accountInvites.tokenHash, hashInviteToken(token)),
        isNull(accountInvites.acceptedAt),
        gt(accountInvites.expiresAt, now),
      ),
    )
    .limit(1);
  if (!row) return null;
  // Any letter case, as createInvite compares: a legacy mixed-case account is a user.
  const existing = await findUserByEmailAnyCase(row.email);
  return {
    id: row.id,
    ownerId: row.ownerId,
    email: row.email,
    role: row.role as MemberRole,
    clientId: row.clientId,
    clientName: row.clientName,
    agencyName: agencyName({ brandName: row.brandName, name: row.ownerName }),
    userExists: Boolean(existing),
  };
}

interface InviteRow {
  id: string;
  owner_id: string;
  email: string;
  role: MemberRole;
  client_id: string | null;
}

interface AcceptRead {
  invite: InviteRow | null;
  ownerPlan: string;
  ownerInTeam: boolean;
  inTeam: boolean;
  ownsTeam: boolean;
  liveSites: number;
}

/** Read the facts of an accept. With `lock`, the invite row is locked too (inside the transaction). */
async function readAcceptFacts(
  q: Queryable,
  userId: string,
  tokenHash: string,
  now: Date,
  lock: boolean,
): Promise<AcceptRead> {
  const { rows } = await q.query<InviteRow>(
    `SELECT id, owner_id, email, role, client_id FROM account_invites
      WHERE token_hash = $1 AND accepted_at IS NULL AND expires_at > $2 ${lock ? 'FOR UPDATE' : ''}`,
    [tokenHash, now],
  );
  const invite = rows[0] ?? null;
  const owner = invite ? await readOwner(q, invite.owner_id) : undefined;
  const { rows: facts } = await q.query<{
    in_team: boolean;
    owns_team: boolean;
    live_sites: string;
    owner_in_team: boolean;
  }>(
    `SELECT EXISTS (SELECT 1 FROM account_members WHERE user_id = $1) AS in_team,
            EXISTS (SELECT 1 FROM account_members WHERE user_id = $3) AS owner_in_team,
            (EXISTS (SELECT 1 FROM account_members WHERE owner_id = $1)
             OR EXISTS (SELECT 1 FROM clients WHERE owner_id = $1)
             OR EXISTS (SELECT 1 FROM account_invites
                         WHERE owner_id = $1 AND accepted_at IS NULL AND expires_at > $2)) AS owns_team,
            (SELECT count(*) FROM domains WHERE user_id = $1 AND archived_at IS NULL) AS live_sites`,
    [userId, now, invite?.owner_id ?? null],
  );
  return {
    invite: owner ? invite : null,
    ownerPlan: owner ? resolveEffectivePlan(owner.plan, owner.role ?? undefined) : 'free',
    ownerInTeam: Boolean(facts[0].owner_in_team),
    // Someone who accepts their own invite would break the not-self check of the table.
    inTeam: facts[0].in_team || invite?.owner_id === userId,
    ownsTeam: facts[0].owns_team,
    liveSites: Number(facts[0].live_sites),
  };
}

export interface AcceptDeps {
  renewingSubscription(userId: string): Promise<boolean>;
}

const defaultAcceptDeps: AcceptDeps = {
  renewingSubscription: async (userId) =>
    (await checkRenewingSubscription(userId, undefined, { ignoreFree: true })) === 'renewing',
};

/**
 * Accept an invite as a signed-in user. The facts are read without the lock to
 * refuse early (and to call Polar outside the lock), then read again under the
 * seat lock, so 2 parallel accepts cannot both pass. A Polar error goes up.
 */
export async function acceptInvite(
  token: string,
  user: Express.User,
  now: Date,
  deps: AcceptDeps = defaultAcceptDeps,
): Promise<{ ownerId: string; role: MemberRole; clientId: string | null }> {
  const tokenHash = hashInviteToken(token);
  const early = await readAcceptFacts(pool, user.id, tokenHash, now, false);
  const earlyFacts = (paid: boolean): AcceptFacts => ({
    invite: early.invite,
    userEmail: user.email,
    ownerPlan: early.ownerPlan,
    ownerInTeam: early.ownerInTeam,
    inTeam: early.inTeam,
    ownsTeam: early.ownsTeam,
    liveSites: early.liveSites,
    paid,
    free: true,
  });
  let paid = user.plan !== 'free';
  const earlyRefusal = acceptRefusal(earlyFacts(paid));
  if (earlyRefusal) throw new AgencyError(earlyRefusal);
  if (!paid) paid = await deps.renewingSubscription(user.id);

  // The early read found the invite, or the early refusal above would have thrown.
  const earlyInvite = early.invite;
  if (!earlyInvite) throw new AgencyError('INVITE_NOT_FOUND');
  const ownerId = earlyInvite.owner_id;
  type Joined = { ownerId: string; role: MemberRole; clientId: string | null };
  const locked = await inTransaction(async (client): Promise<Locked<Joined>> => {
    // The lock comes first, as in createInvite, so the 2 never wait for each other's rows.
    await lockSeats(client, ownerId);
    // A paused member gets a free seat before this invite does.
    const fitted = await fitForMember(client, ownerId, earlyInvite.role, now);
    const fresh = await readAcceptFacts(client, user.id, tokenHash, now, true);
    const invite = fresh.invite;
    if (!invite && fitted?.decision.cancelInvites.includes(earlyInvite.id)) {
      return { fitted, refused: 'NO_FREE_SEAT' };
    }
    const owner = invite ? await readOwner(client, invite.owner_id) : undefined;
    const free =
      invite && owner
        ? await hasRoom(client, owner, invite.role, invite.client_id, invite.email, now)
        : false;
    const refusal = acceptRefusal({
      invite,
      userEmail: user.email,
      ownerPlan: fresh.ownerPlan,
      ownerInTeam: fresh.ownerInTeam,
      inTeam: fresh.inTeam,
      ownsTeam: fresh.ownsTeam,
      liveSites: fresh.liveSites,
      paid,
      free,
    });
    if (refusal || !invite) return { fitted, refused: refusal ?? 'INVITE_NOT_FOUND' };

    try {
      await client.query(
        'INSERT INTO account_members (user_id, owner_id, role, client_id) VALUES ($1, $2, $3, $4)',
        [user.id, invite.owner_id, invite.role, invite.client_id],
      );
    } catch (err) {
      // The user joined another team in the same moment (the primary key is the rule).
      if (pgCode(err) === UNIQUE_VIOLATION) throw new AgencyError('ALREADY_IN_TEAM');
      throw err;
    }
    await client.query('UPDATE account_invites SET accepted_at = $2 WHERE id = $1', [
      invite.id,
      now,
    ]);
    return {
      fitted,
      refused: null,
      value: { ownerId: invite.owner_id, role: invite.role, clientId: invite.client_id },
    };
  });
  return settle(ownerId, locked);
}

/** Sign-up cannot go on: the address or the username is taken. The route answers 400. */
export class InviteSignUpError extends Error {
  readonly reason: 'EMAIL_EXISTS' | 'USERNAME_TAKEN';

  constructor(reason: 'EMAIL_EXISTS' | 'USERNAME_TAKEN') {
    super(reason);
    this.name = 'InviteSignUpError';
    this.reason = reason;
  }
}

/**
 * Make the user of an invite (the invite proves the email) and accept it. The
 * invite is checked before the user exists. When the accept fails after that,
 * the new user is deleted. The caller validated the username and the password.
 */
export async function signUpWithInvite(
  token: string,
  input: { username: string; password: string; marketingConsent: boolean },
  now: Date,
): Promise<User> {
  if (isSelfHosted()) throw new SignupClosedError();
  const preview = await readInvite(token, now);
  if (!preview) throw new AgencyError('INVITE_NOT_FOUND');
  const owner = await readOwner(pool, preview.ownerId);
  const early = acceptRefusal({
    invite: preview,
    userEmail: preview.email,
    ownerPlan: resolveEffectivePlan(owner?.plan, owner?.role ?? undefined),
    // acceptInvite reads it under the lock.
    ownerInTeam: false,
    inTeam: false,
    ownsTeam: false,
    liveSites: 0,
    paid: false,
    free: true,
  });
  if (early) throw new AgencyError(early);
  if (preview.userExists) throw new InviteSignUpError('EMAIL_EXISTS');

  const username = normalizeUsername(input.username);
  const [taken] = await db
    .select({ id: users.id })
    .from(users)
    .where(eq(users.username, username))
    .limit(1);
  if (taken) throw new InviteSignUpError('USERNAME_TAKEN');

  const password = await bcrypt.hash(input.password, 10);
  let created: User;
  try {
    [created] = await db
      .insert(users)
      .values({
        username,
        password,
        email: preview.email,
        name: input.username.trim(),
        role: 'user',
        createdVia: 'invite',
        ...marketingConsentColumns(input.marketingConsent, now),
      })
      .returning();
  } catch (err) {
    if (pgCode(err) === UNIQUE_VIOLATION) throw new InviteSignUpError('USERNAME_TAKEN');
    throw err;
  }

  try {
    // A new user has no Polar customer: nothing to ask there.
    await acceptInvite(token, created, now, { renewingSubscription: async () => false });
  } catch (err) {
    await storage.deleteUser(created.id).catch(() => {
      console.error(`[invite] sign-up cleanup failed for user ${created.id}`);
    });
    throw err;
  }
  return created;
}

/** A new token and a new expiry for an unaccepted invite of the owner. The old token stops working. */
export async function resendInvite(
  ownerId: string,
  inviteId: string,
  now: Date,
  scope?: InviteScope,
): Promise<{ token: string; email: string; role: MemberRole; clientId: string | null }> {
  const token = newInviteToken();
  const expiresAt = new Date(now.getTime() + INVITE_DAYS * DAY_MS);
  type Resent = { token: string; email: string; role: MemberRole; clientId: string | null };
  const locked = await inTransaction(async (client): Promise<Locked<Resent>> => {
    await lockSeats(client, ownerId);
    const { rows } = await client.query<InviteRow>(
      `SELECT id, owner_id, email, role, client_id FROM account_invites
        WHERE id = $1 AND owner_id = $2 AND accepted_at IS NULL${
          scope ? " AND role = 'client' AND client_id = $3" : ''
        } FOR UPDATE`,
      scope ? [inviteId, ownerId, scope.clientId] : [inviteId, ownerId],
    );
    const invite = rows[0];
    const owner = await readOwner(client, ownerId);
    if (!invite || !owner) throw new AgencyError('INVITE_NOT_FOUND');
    if (clientInviteOff(owner, invite.role)) throw new AgencyError('INVITE_OFF');
    // A paused member gets a free seat before this invite does.
    const fitted = await fitForMember(client, ownerId, invite.role, now);
    // An expired invite holds no seat: it needs one again.
    if (!(await hasRoom(client, owner, invite.role, invite.client_id, invite.email, now))) {
      return { fitted, refused: invite.role === 'client' ? 'CLIENT_USER_LIMIT' : 'NO_FREE_SEAT' };
    }
    await client.query(
      'UPDATE account_invites SET token_hash = $2, expires_at = $3, created_at = NOW() WHERE id = $1',
      [invite.id, hashInviteToken(token), expiresAt],
    );
    return {
      fitted,
      refused: null,
      value: { token, email: invite.email, role: invite.role, clientId: invite.client_id },
    };
  });
  return settle(ownerId, locked);
}

/** Delete an unaccepted invite of the owner. False when there is none. */
export async function cancelInvite(
  ownerId: string,
  inviteId: string,
  scope?: InviteScope,
): Promise<boolean> {
  const deleted = await db
    .delete(accountInvites)
    .where(
      and(
        eq(accountInvites.id, inviteId),
        eq(accountInvites.ownerId, ownerId),
        isNull(accountInvites.acceptedAt),
        ...(scope
          ? [eq(accountInvites.role, scope.role), eq(accountInvites.clientId, scope.clientId)]
          : []),
      ),
    )
    .returning({ id: accountInvites.id });
  return deleted.length > 0;
}
