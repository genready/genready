import type { Request, Response, NextFunction } from 'express';
import { eq } from 'drizzle-orm';
import { accountMembers, clients } from '@shared/schemas/agency';
import {
  AGENCY_CODES,
  isAgencyPlan,
  SEAT_SUSPENDED_MESSAGE,
  type AccountRole,
  type AccountView,
  type AgencyCode,
  type MemberRole,
} from '@shared/ee/agency';
import type { PlanName } from '@shared/plans';
import { isSelfHosted } from '../selfHost/mode';
import { resolveEffectivePlan, storedPlan } from '../selfHost/plan';
import { storage } from '../storage';
import { apiError, API_ERROR_CODES } from '../utils/apiResponse';
import { agencyName } from '../utils/pdfBranding';

/**
 * Who the data of a request belongs to. Every authentication path sets it
 * (req.account) right after req.user. A user without an account_members row
 * is the owner of their own account: that is every account without a team.
 */
export interface Account {
  /** The signed-in person (req.user.id). */
  actorId: string;
  /** The user whose data the request reads and writes. */
  ownerId: string;
  role: AccountRole;
  /** The effective plan of the owner. */
  plan: PlanName;
  /** Set for a client user only. */
  clientId?: string;
  /**
   * The owner's row (req.user itself for an owner): branding, trial, raw plan.
   * In a self-hosted copy the plan is selfhost and there is no trial.
   */
  owner: Express.User;
  /** A paused seat, or an owner without an Agency plan. Always false for an owner. */
  off: boolean;
}

export interface Membership {
  ownerId: string;
  role: MemberRole;
  clientId: string | null;
  suspendedAt: Date | null;
}

export interface AccountDeps {
  readMembership(userId: string): Promise<Membership | null>;
  readUser(id: string): Promise<Express.User | undefined>;
}

const MESSAGES = {
  CLIENT_ACCOUNT: 'This login opens the client portal only.',
  SEAT_SUSPENDED: SEAT_SUSPENDED_MESSAGE,
  CLIENT_ACCESS_OFF: 'The client portal of this agency is off. Ask the agency to turn it on again.',
  OWNER_ONLY: 'Only the account owner can do this.',
} as const;

const PLAN_REQUIRED_MESSAGE = 'Teams and clients are part of the Agency plan.';

/**
 * The row of the owner as the routes read it. Several routes read the plan and
 * the trial from it, so in a self-hosted copy it gets the plan of that copy. In
 * the cloud it is the row itself, unless the row names the plan selfhost.
 */
function ownerRow(user: Express.User): Express.User {
  if (isSelfHosted()) return { ...user, plan: storedPlan(user.plan), trialEndsAt: null };
  return user.plan === 'selfhost' ? { ...user, plan: storedPlan(user.plan) } : user;
}

/** The account of a user who has no account_members row. */
export function ownerAccount(user: Express.User): Account {
  return {
    actorId: user.id,
    ownerId: user.id,
    role: 'owner',
    plan: resolveEffectivePlan(user.plan, user.role),
    owner: ownerRow(user),
    off: false,
  };
}

const UNDEFINED_TABLE = '42P01';
const MISSING_TABLE_LOG_INTERVAL_MS = 60_000;
let missingTableLoggedAt = Number.NEGATIVE_INFINITY;

/** The driver raises the code on the error, Drizzle may wrap it in err.cause. */
export function isUndefinedTable(err: unknown): boolean {
  const e = err as { code?: unknown; cause?: { code?: unknown } } | null;
  return e?.code === UNDEFINED_TABLE || e?.cause?.code === UNDEFINED_TABLE;
}

/**
 * The table is created by hand on a deploy. While it is missing, every user
 * has no row and so is the owner of their own account, which is the state
 * before this feature. Log it loudly, at most once in 60 seconds.
 */
function logMissingTable(): void {
  const now = Date.now();
  if (now - missingTableLoggedAt < MISSING_TABLE_LOG_INTERVAL_MS) return;
  missingTableLoggedAt = now;
  console.error('[account] account_members table is missing: every user resolves as owner');
}

/** One primary-key read. The database module loads on first use, so importing this file needs no database. */
async function readMembership(userId: string): Promise<Membership | null> {
  const { db } = await import('../db');
  let row;
  try {
    [row] = await db
      .select({
        ownerId: accountMembers.ownerId,
        role: accountMembers.role,
        clientId: accountMembers.clientId,
        suspendedAt: accountMembers.suspendedAt,
      })
      .from(accountMembers)
      .where(eq(accountMembers.userId, userId))
      .limit(1);
  } catch (err) {
    // Only an undefined table reads as "no row". Any other error fails closed.
    if (!isUndefinedTable(err)) throw err;
    logMissingTable();
    return null;
  }
  if (!row) return null;
  // The check constraint allows only these 2. Anything else is refused, never read as an owner.
  if (row.role !== 'member' && row.role !== 'client') {
    throw new Error(`account_members: unknown role for user ${userId}`);
  }
  // A client user without a client must never reach a filter on account.clientId.
  if (row.role === 'client' && !row.clientId) {
    throw new Error(`account_members: client row without client_id for user ${userId}`);
  }
  return { ...row, role: row.role };
}

/** A membership read that started before the user row came back. */
export interface MembershipPreRead {
  userId: string;
  read: Promise<Membership | null>;
}

/**
 * Start the membership read of a user id in parallel with the user read.
 * Pass the result to attachAccount. A failure is raised there, where the
 * read is awaited. The handler here keeps an early return of the caller
 * (user not found, user read failed) from leaving an unhandled rejection.
 */
export function startMembershipRead(userId: string): MembershipPreRead {
  const read = readMembership(userId);
  read.catch(() => undefined);
  return { userId, read };
}

const defaultDeps: AccountDeps = {
  readMembership,
  readUser: (id) => storage.getUser(id),
};

/**
 * The account of a signed-in user. Null when the owner row is gone.
 * No cache: a removal or a suspension acts on the next request.
 */
export async function resolveAccount(
  user: Express.User,
  deps: AccountDeps = defaultDeps,
): Promise<Account | null> {
  const row = await deps.readMembership(user.id);
  if (!row) return ownerAccount(user);

  const owner = await deps.readUser(row.ownerId);
  if (!owner) return null;

  const plan = resolveEffectivePlan(owner.plan, owner.role);
  return {
    actorId: user.id,
    ownerId: owner.id,
    role: row.role,
    plan,
    ...(row.role === 'client' && row.clientId ? { clientId: row.clientId } : {}),
    owner: ownerRow(owner),
    off: row.suspendedAt !== null || !isAgencyPlan(plan),
  };
}

/** Routes that every role may use, also with a paused seat. */
export const ACCOUNT_ALLOWLIST: readonly { method: string; path: string }[] = [
  { method: 'GET', path: '/api/auth/user' },
  { method: 'POST', path: '/api/profile/change-password' },
  { method: 'POST', path: '/api/profile/avatar' },
  { method: 'PUT', path: '/api/profile/marketing-consent' },
  { method: 'PUT', path: '/api/profile/regression-emails' },
  { method: 'POST', path: '/api/ee/team/leave' },
  // Telemetry of the person: reads no data.
  { method: 'POST', path: '/api/client-errors' },
  { method: 'POST', path: '/api/events' },
];

const PORTAL = '/api/ee/client';

/** The path without the query string, lower case (Express routes ignore case), no trailing slash. */
function normalPath(path: string): string {
  const bare = path.split('?')[0].toLowerCase();
  const trimmed = bare.replace(/\/+$/, '');
  return trimmed === '' ? '/' : trimmed;
}

function refusal(code: keyof typeof MESSAGES): { code: AgencyCode; message: string } {
  return { code: AGENCY_CODES[code], message: MESSAGES[code] };
}

/** Why the account may not use this route, or null when it may. */
export function accessRefusal(
  account: Account,
  method: string,
  path: string,
): { code: AgencyCode; message: string } | null {
  const p = normalPath(path);
  const m = method.toUpperCase();
  if (ACCOUNT_ALLOWLIST.some((r) => r.method === m && r.path === p)) return null;

  if (account.role === 'client') {
    const inPortal = p === PORTAL || p.startsWith(`${PORTAL}/`);
    if (!inPortal) return refusal('CLIENT_ACCOUNT');
    return account.off ? refusal('CLIENT_ACCESS_OFF') : null;
  }
  if (account.role === 'member' && account.off) return refusal('SEAT_SUSPENDED');
  return null;
}

/** What a shared report reads. Anyone with the link may, without an account. */
const SHARED_REPORT_READS = ['/api/domains/', '/api/site-analyses/', '/api/report/'] as const;

export function readsSharedReport(method: string, path: string): boolean {
  const p = normalPath(path);
  return method.toUpperCase() === 'GET' && SHARED_REPORT_READS.some((r) => p.startsWith(r));
}

/** A pre-read is used only for the user it was started for. */
function depsFor(user: Express.User, preRead?: MembershipPreRead): AccountDeps {
  return preRead && preRead.userId === user.id
    ? { ...defaultDeps, readMembership: () => preRead.read }
    : defaultDeps;
}

/**
 * Set req.account for req.user. Answers and returns false when the account
 * may not use the route (403) or its owner row is gone (401). A failed read
 * throws to the caller, which must not call next().
 *
 * With `orVisitor`, a refused account goes on as a person without an account.
 * Only for a route that serves such a person too.
 */
export async function attachAccount(
  req: Request,
  res: Response,
  style: 'json' | 'api',
  preRead?: MembershipPreRead,
  { orVisitor = false }: { orVisitor?: boolean } = {},
): Promise<boolean> {
  const account = req.user ? await resolveAccount(req.user, depsFor(req.user, preRead)) : null;
  if (!account) {
    if (style === 'api') apiError(res, 401, API_ERROR_CODES.UNAUTHORIZED, 'User not found');
    else res.status(401).json({ message: 'User not found' });
    return false;
  }

  const refused = accessRefusal(account, req.method, req.originalUrl);
  if (refused && orVisitor) {
    req.user = undefined;
    return true;
  }
  if (refused) {
    if (style === 'api') apiError(res, 403, refused.code, refused.message);
    else res.status(403).json(refused);
    return false;
  }

  req.account = account;
  return true;
}

/** 403 OWNER_ONLY unless the signed-in user is the owner. */
export function requireOwner(req: Request, res: Response, next: NextFunction): void {
  if (req.account?.role !== 'owner') {
    res.status(403).json(refusal('OWNER_ONLY'));
    return;
  }
  next();
}

/** 403 PLAN_REQUIRED unless the owner has an Agency plan. */
export function requireAgencyPlan(req: Request, res: Response, next: NextFunction): void {
  if (!isAgencyPlan(req.account?.plan)) {
    res.status(403).json({ code: 'PLAN_REQUIRED', message: PLAN_REQUIRED_MESSAGE });
    return;
  }
  next();
}

/** The owner or a member. A client user gets 403. */
export function requireTeamRole(req: Request, res: Response, next: NextFunction): void {
  const role = req.account?.role;
  if (role !== 'owner' && role !== 'member') {
    res.status(403).json(refusal('CLIENT_ACCOUNT'));
    return;
  }
  next();
}

/** A client user only. An owner or a member gets 404: they never see the portal API. */
export function requireClient(req: Request, res: Response, next: NextFunction): void {
  if (req.account?.role !== 'client') {
    res.status(404).json({ code: 'NOT_FOUND', message: 'Not found' });
    return;
  }
  next();
}

/** The name of a client row, or null when the row is gone. */
export async function readClientName(clientId: string): Promise<string | null> {
  const { db } = await import('../db');
  const [row] = await db
    .select({ name: clients.name })
    .from(clients)
    .where(eq(clients.id, clientId))
    .limit(1);
  return row?.name ?? null;
}

/**
 * The agency name of the `account` block. A client user sees the brand name or
 * null, never the account name of the owner as a person.
 */
function agencyNameShown(account: Account, isAgency: boolean): string | null {
  if (!isAgency) return null;
  if (account.role === 'client') return account.owner.brandName?.trim() || null;
  return agencyName(account.owner);
}

/**
 * The `account` block of GET /api/auth/user. An owner without an Agency plan
 * runs no agency, so agencyName is null for that owner.
 */
export async function accountView(
  account: Account,
  readName: (clientId: string) => Promise<string | null> = readClientName,
): Promise<AccountView> {
  const isAgency = account.role !== 'owner' || isAgencyPlan(account.plan);
  return {
    role: account.role,
    // The plan of the agency is not the business of its client. The portal reads no plan.
    plan: account.role === 'client' ? null : account.plan,
    off: account.off,
    agencyName: agencyNameShown(account, isAgency),
    clientId: account.clientId ?? null,
    clientName: account.clientId ? await readName(account.clientId) : null,
  };
}
