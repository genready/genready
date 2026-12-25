import type { PoolClient } from '../dbTypes';
import { isAgencyPlan, type MemberRole } from '@shared/ee/agency';
import { getPlanLimits } from '@shared/plans';
import { pool } from '../db';
import { resolveEffectivePlan } from '../selfHost/plan';
import { inTransaction } from '../services/aiTracking/transaction';
import { agencyName } from '../utils/pdfBranding';
import { isUndefinedTable } from './account';
import { AgencyError } from './errors';
import { getAppBaseUrl } from '../utils/appBaseUrl';
import { sendInvitesCancelledEmail, sendMembershipEmail } from './membershipEmail';

/**
 * The seat lock of the owner: invites, accepts, resends, picks and plan
 * changes of one owner run one by one. Take it once per transaction, first.
 */
export async function lockSeats(client: PoolClient, ownerId: string): Promise<void> {
  await client.query(`SELECT pg_advisory_xact_lock(hashtextextended('seat-limit:' || $1, 0))`, [
    ownerId,
  ]);
}

/** A member or a client user, as the seat rule sees it. */
export interface SeatRow {
  userId: string;
  createdAt: Date;
  suspendedAt: Date | null;
}

export interface SeatDecision {
  suspend: string[];
  resume: string[];
  cancelInvites: string[];
}

export interface SeatInput {
  agency: boolean;
  seats: number;
  members: SeatRow[];
  clients: SeatRow[];
  openInvites: { id: string; createdAt: Date }[];
}

const byAge = <T extends { createdAt: Date }>(a: T, b: T, idOf: (t: T) => string): number =>
  a.createdAt.getTime() - b.createdAt.getTime() || idOf(a).localeCompare(idOf(b));
const rowsByAge = (rows: SeatRow[]): SeatRow[] =>
  [...rows].sort((a, b) => byAge(a, b, (r) => r.userId));
const invitesByAge = (rows: SeatInput['openInvites']) =>
  [...rows].sort((a, b) => byAge(a, b, (r) => r.id));

/**
 * Who loses a seat, who gets one back and which open member invites end.
 * Pure, and idempotent: the answer for the rows after it is empty.
 *
 * Not Agency: every member and client user is suspended and every open member
 * invite ends. Agency: the owner takes 1 seat, so `seats - 1` members can be
 * active. Active members stay, oldest first. The newest active members over
 * the limit are suspended. Under the limit, the oldest suspended members come
 * back. The newest open invites beyond the free seats end. A client user never
 * takes a seat, so every suspended client user comes back.
 */
export function decideSeats(input: SeatInput): SeatDecision {
  const members = rowsByAge(input.members);
  const clients = rowsByAge(input.clients);
  const invites = invitesByAge(input.openInvites);
  const isLive = (r: SeatRow) => r.suspendedAt === null;
  const ids = (rows: SeatRow[]) => rows.map((r) => r.userId);

  if (!input.agency) {
    return {
      suspend: ids([...members, ...clients].filter(isLive)),
      resume: [],
      cancelInvites: invites.map((i) => i.id),
    };
  }

  const allowed = Math.max(input.seats - 1, 0);
  const active = members.filter(isLive);
  const suspended = members.filter((r) => !isLive(r));
  const suspend = active.slice(allowed);
  const resumeMembers = suspended.slice(0, Math.max(allowed - active.length, 0));
  const room = allowed - Math.min(active.length, allowed) - resumeMembers.length;
  return {
    suspend: ids(suspend),
    resume: [...ids(resumeMembers), ...ids(clients.filter((r) => !isLive(r)))],
    cancelInvites: invites.slice(room).map((i) => i.id),
  };
}

interface OwnerRow {
  plan: string | null;
  role: string | null;
  name: string | null;
  brand_name: string | null;
}

interface MemberDbRow {
  user_id: string;
  role: MemberRole;
  created_at: Date;
  suspended_at: Date | null;
  email: string;
  client_name: string | null;
}

interface InviteDbRow {
  id: string;
  created_at: Date;
}

/** Someone who must hear that the seat is paused. Read inside the transaction, used after the commit. */
interface Notice {
  email: string;
  role: MemberRole;
  clientName: string | null;
}

/** What a fit did, for the log and the emails after the commit. */
export interface Fitted {
  decision: SeatDecision;
  notices: Notice[];
  agency: string;
  /** The plan after the fit, for the owner email of cancelled invites. */
  plan?: { agency: boolean; seats: number };
  /** The addresses of the open invites that this fit deleted. Never logged. */
  cancelledEmails?: string[];
}

const EMPTY: SeatDecision = { suspend: [], resume: [], cancelInvites: [] };

/**
 * Read the account of the owner, decide, and write. The caller holds the seat
 * lock inside a transaction (lockSeats) and calls reportFit after the commit.
 * Never take the lock again here: one lock per transaction.
 */
export async function fitSeats(client: PoolClient, ownerId: string, now: Date): Promise<Fitted> {
  const { rows: owners } = await client.query<OwnerRow>(
    'SELECT plan, role, name, brand_name FROM users WHERE id = $1',
    [ownerId],
  );
  const owner = owners[0];
  if (!owner) return { decision: EMPTY, notices: [], agency: '' };

  const { rows: people } = await client.query<MemberDbRow>(
    `SELECT m.user_id, m.role, m.created_at, m.suspended_at, u.email, c.name AS client_name
       FROM account_members m
       JOIN users u ON u.id = m.user_id
       LEFT JOIN clients c ON c.id = m.client_id
      WHERE m.owner_id = $1`,
    [ownerId],
  );
  const { rows: invites } = await client.query<InviteDbRow>(
    `SELECT id, created_at FROM account_invites
      WHERE owner_id = $1 AND role = 'member' AND accepted_at IS NULL AND expires_at > $2`,
    [ownerId, now],
  );
  const toRow = (r: MemberDbRow): SeatRow => ({
    userId: r.user_id,
    createdAt: new Date(r.created_at),
    suspendedAt: r.suspended_at ? new Date(r.suspended_at) : null,
  });

  const plan = resolveEffectivePlan(owner.plan, owner.role ?? undefined);
  const agency = isAgencyPlan(plan);
  const seats = getPlanLimits(plan).seats;
  const decision = decideSeats({
    agency,
    seats,
    members: people.filter((p) => p.role === 'member').map(toRow),
    clients: people.filter((p) => p.role === 'client').map(toRow),
    openInvites: invites.map((i) => ({ id: i.id, createdAt: new Date(i.created_at) })),
  });

  if (decision.suspend.length > 0) {
    await client.query(
      'UPDATE account_members SET suspended_at = $2 WHERE user_id = ANY($1::uuid[]) AND suspended_at IS NULL',
      [decision.suspend, now],
    );
  }
  if (decision.resume.length > 0) {
    await client.query(
      'UPDATE account_members SET suspended_at = NULL WHERE user_id = ANY($1::uuid[])',
      [decision.resume],
    );
  }
  let cancelledEmails: string[] = [];
  if (decision.cancelInvites.length > 0) {
    const { rows: gone } = await client.query<{ email: string }>(
      'DELETE FROM account_invites WHERE id = ANY($1::uuid[]) AND accepted_at IS NULL RETURNING email',
      [decision.cancelInvites],
    );
    cancelledEmails = gone.flatMap((r) => (r.email ? [r.email] : [])).sort();
  }

  const suspended = new Set(decision.suspend);
  return {
    decision,
    notices: people
      .filter((p) => suspended.has(p.user_id))
      .map((p) => ({ email: p.email, role: p.role, clientName: p.client_name })),
    agency: agencyName({ brandName: owner.brand_name, name: owner.name }),
    plan: { agency, seats },
    cancelledEmails,
  };
}

/**
 * Tell the owner which open invites the fit cancelled: one email, best effort,
 * after the commit. Never throws: a failed read is logged (the owner id and the
 * error name), and sendInvitesCancelledEmail never throws.
 */
async function notifyOwnerOfCancelledInvites(ownerId: string, fitted: Fitted): Promise<void> {
  const emails = fitted.cancelledEmails ?? [];
  if (!fitted.plan || emails.length === 0) return;
  let to: string | undefined;
  try {
    const { rows } = await pool.query<{ email: string }>('SELECT email FROM users WHERE id = $1', [
      ownerId,
    ]);
    to = rows[0]?.email;
  } catch (err) {
    console.error(
      `[seat-limit] owner ${ownerId}: owner read for the invite email failed (${err instanceof Error ? err.name : 'unknown'})`,
    );
  }
  if (!to) return;
  await sendInvitesCancelledEmail(to, {
    agency: fitted.plan.agency,
    seats: fitted.plan.seats,
    emails,
    teamUrl: `${getAppBaseUrl()}/settings/team`,
  });
}

/** Mail the newly suspended people, best effort, after the commit. sendMembershipEmail never throws. */
async function notifySuspended(fitted: Fitted): Promise<void> {
  await Promise.all(
    fitted.notices.map((n) =>
      sendMembershipEmail('suspended', n.email, {
        agencyName: fitted.agency,
        role: n.role,
        clientName: n.clientName,
      }),
    ),
  );
}

/**
 * Fit the team to the plan of the owner. A plan that is not Agency suspends
 * every member and client user. A smaller Agency size suspends the newest
 * members. A bigger one brings them back. One transaction under the seat lock,
 * the same lock as createInvite and acceptInvite. Safe to call again. A
 * trial uses the seats of its plan (the plan column holds it).
 *
 * The emails go out after the commit and never fail the call: the newly
 * suspended people, and one email to the owner that lists the open invites
 * that the fit cancelled. A missing
 * account_members table (the deploy has not made it yet) does nothing, so a
 * plan change is never lost for it. Any other error goes up.
 */
export async function applySeatLimit(
  ownerId: string,
  now: Date = new Date(),
): Promise<SeatDecision> {
  let fitted: Fitted;
  try {
    fitted = await inTransaction(async (client) => {
      await lockSeats(client, ownerId);
      return fitSeats(client, ownerId, now);
    });
  } catch (err) {
    if (!isUndefinedTable(err)) throw err;
    console.error('[seat-limit] a team table is missing: no seat limit applied');
    return EMPTY;
  }

  await reportFit(ownerId, fitted);
  await notifyOwnerOfCancelledInvites(ownerId, fitted);
  return fitted.decision;
}

/**
 * After the commit of a fit: log what changed and mail the newly suspended
 * people. A cancelled open invite is logged with its id, so a dropped invite
 * is never silent. Never throws (sendMembershipEmail never throws).
 */
export async function reportFit(ownerId: string, fitted: Fitted): Promise<void> {
  const { decision } = fitted;
  if (decision.suspend.length + decision.resume.length + decision.cancelInvites.length > 0) {
    console.log(
      `[seat-limit] owner ${ownerId}: suspended ${decision.suspend.length}, resumed ${decision.resume.length}, invites cancelled ${decision.cancelInvites.length}`,
    );
  }
  if (decision.cancelInvites.length > 0) {
    console.warn(
      `[seat-limit] owner ${ownerId}: open member invites cancelled, no seat left: ${decision.cancelInvites.join(', ')}`,
    );
  }
  await notifySuspended(fitted);
}

/** The seats of the owner: the plan size, and the owner, active members and open member invites in it. */
export async function seatUsage(
  ownerId: string,
  now: Date,
): Promise<{ seats: number; used: number; activeMembers: number; openInvites: number }> {
  const { rows } = await pool.query<{
    plan: string | null;
    role: string | null;
    active: string;
    open: string;
  }>(
    `SELECT u.plan, u.role,
            (SELECT count(*) FROM account_members
              WHERE owner_id = u.id AND role = 'member' AND suspended_at IS NULL) AS active,
            (SELECT count(*) FROM account_invites
              WHERE owner_id = u.id AND role = 'member' AND accepted_at IS NULL
                AND expires_at > $2) AS open
       FROM users u WHERE u.id = $1`,
    [ownerId, now],
  );
  const row = rows[0];
  const plan = resolveEffectivePlan(row?.plan, row?.role ?? undefined);
  const activeMembers = Number(row?.active ?? 0);
  const openInvites = Number(row?.open ?? 0);
  return {
    seats: getPlanLimits(plan).seats,
    used: 1 + activeMembers + openInvites,
    activeMembers,
    openInvites,
  };
}

/**
 * The pick of the owner: these members are active, the other members are
 * suspended. Under the seat lock. Throws TOO_MANY_ACTIVE for more ids than
 * `seats - 1`. An id that is not a member of this owner is ignored. Then the
 * seat rule runs in the same transaction, so open invites over the limit end.
 * No email: the owner made the change. The pick is the set of active members,
 * and decideSeats keeps the active members first, so it needs no column.
 */
export async function setActiveMembers(
  ownerId: string,
  userIds: string[],
  now: Date,
): Promise<void> {
  const picked = [...new Set(userIds)];
  await inTransaction(async (client) => {
    await lockSeats(client, ownerId);
    const { rows } = await client.query<{ plan: string | null; role: string | null }>(
      'SELECT plan, role FROM users WHERE id = $1',
      [ownerId],
    );
    const plan = resolveEffectivePlan(rows[0]?.plan, rows[0]?.role ?? undefined);
    if (picked.length > getPlanLimits(plan).seats - 1) throw new AgencyError('TOO_MANY_ACTIVE');

    await client.query(
      `UPDATE account_members SET suspended_at = NULL
        WHERE owner_id = $1 AND role = 'member' AND user_id = ANY($2::uuid[])`,
      [ownerId, picked],
    );
    await client.query(
      `UPDATE account_members SET suspended_at = $3
        WHERE owner_id = $1 AND role = 'member' AND suspended_at IS NULL
          AND NOT (user_id = ANY($2::uuid[]))`,
      [ownerId, picked, now],
    );
    await fitSeats(client, ownerId, now);
  });
}
