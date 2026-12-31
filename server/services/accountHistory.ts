import { and, count, desc, eq, sql } from 'drizzle-orm';
import { accountHistory } from '@shared/schemas/analytics';
import { analysisReports } from '@shared/schemas/reports';
import { users } from '@shared/schemas/auth';
import { siteAnalyses } from '@shared/schemas/domains';
import { db } from '../db';
import type { DbExecutor } from '../dbExecutor';
import { withKeyLock } from '../utils/keyedLock';
import { errorKind } from '../utils/logSafeError';
import { internalUserIds } from './internalAccounts';

/**
 * The history of accounts: how many stay, how many leave, and why. The events
 * of an account go with it and after 12 months, these rows stay. No call here
 * ever rejects: a sign-up, a webhook or a deletion must not fail because of it.
 */

export type HistoryKind =
  'signup' | 'plan_changed' | 'first_payment' | 'cancel_scheduled' | 'cancel_undone' | 'deleted';

/** The list that Polar shows to a person who cancels. */
export const CANCEL_REASONS = [
  'customer_service',
  'low_quality',
  'missing_features',
  'switched_service',
  'too_complex',
  'too_expensive',
  'unused',
  'other',
] as const;

export type DeletedBy = 'self' | 'admin' | 'unclaimed';

export interface HistoryInput {
  userId: string;
  kind: Exclude<HistoryKind, 'deleted'>;
  fromPlan?: string | null;
  toPlan?: string | null;
  trial?: boolean;
  detail?: string;
}

export interface DeletionFacts {
  plan: string;
  paid: boolean;
  accountAgeDays: number;
  daysOnPlan: number | null;
  finishedScans: number;
  internal: boolean;
}

interface EarlierRow {
  kind: string;
  createdAt: Date;
}

const DAY_MS = 24 * 60 * 60 * 1000;
const NOT_PAID = ['free', 'internal', 'selfhost'];

/** A plan that a customer pays for, or tries before paying. */
export const isPaidPlan = (plan: string | null | undefined): plan is string =>
  Boolean(plan) && !NOT_PAID.includes(plan as string);

/** Full days between two times, never below 0. */
export const fullDays = (from: Date, to: Date): number =>
  Math.max(0, Math.floor((to.getTime() - from.getTime()) / DAY_MS));

/** One value of the list of Polar. A value that we do not know yet is `other`. */
export function cancelReason(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  return CANCEL_REASONS.find((reason) => reason === value) ?? 'other';
}

function logFailure(what: string, error: unknown): void {
  // The message of a database error has the parameters, and so the user ID.
  console.error(`[account-history] ${what}: ${errorKind(error)}`);
}

/** The rows of the user, the newest first. */
const earlierRows = (userId: string): Promise<EarlierRow[]> =>
  db
    .select({ kind: accountHistory.kind, createdAt: accountHistory.createdAt })
    .from(accountHistory)
    .where(eq(accountHistory.userId, userId))
    .orderBy(desc(accountHistory.createdAt), desc(accountHistory.id));

const hasPaid = (rows: EarlierRow[]) => rows.some((row) => row.kind === 'first_payment');

function daysOnPlan(plan: string | null | undefined, rows: EarlierRow[], now: Date): number | null {
  const change = rows.find((row) => row.kind === 'plan_changed');
  return isPaidPlan(plan) && change ? fullDays(change.createdAt, now) : null;
}

/** Polar sends the same news several times. */
function isKnown(kind: HistoryKind, rows: EarlierRow[]): boolean {
  if (kind === 'first_payment') return hasPaid(rows);
  if (kind !== 'cancel_scheduled' && kind !== 'cancel_undone') return false;
  const latest = rows.find((row) =>
    ['cancel_scheduled', 'cancel_undone', 'plan_changed'].includes(row.kind),
  );
  return (latest?.kind === 'cancel_scheduled') === (kind === 'cancel_scheduled');
}

async function writeRow(input: HistoryInput): Promise<void> {
  const { userId, kind } = input;
  const [user] = await db
    .select({ createdAt: users.createdAt })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  if (!user) return;
  const rows = await earlierRows(userId);
  if (isKnown(kind, rows)) return;
  const now = new Date();
  const isChange = kind === 'plan_changed';
  await db.insert(accountHistory).values({
    userId,
    kind,
    fromPlan: input.fromPlan,
    toPlan: input.toPlan,
    trial: input.trial,
    detail: input.detail,
    paid: isChange ? hasPaid(rows) : null,
    daysOnPlan: isChange ? daysOnPlan(input.fromPlan, rows, now) : null,
    accountAgeDays: fullDays(user.createdAt, now),
    internal: (await internalUserIds()).includes(userId),
  });
}

/**
 * Keeps one step of an account. The calls for one account run one after the
 * other, so two webhooks at the same time do not both write a first payment.
 */
export async function recordAccountHistory(input: HistoryInput): Promise<void> {
  try {
    await withKeyLock(`history:${input.userId}`, () => writeRow(input));
  } catch (error) {
    logFailure(`${input.kind} was not stored`, error);
  }
}

async function finishedScans(userId: string): Promise<number> {
  const [[pages], [sites]] = await Promise.all([
    db
      .select({ n: count() })
      .from(analysisReports)
      .where(and(eq(analysisReports.userId, userId), eq(analysisReports.status, 'complete'))),
    db
      .select({ n: count() })
      .from(siteAnalyses)
      .where(and(eq(siteAnalyses.userId, userId), eq(siteAnalyses.status, 'complete'))),
  ]);
  return pages.n + sites.n;
}

/** What to keep about an account. Read it before the rows of the account go. */
export async function readDeletionFacts(userId: string): Promise<DeletionFacts | null> {
  try {
    const [user] = await db
      .select({ plan: users.plan, createdAt: users.createdAt })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);
    if (!user) return null;
    const [rows, scans, internal] = await Promise.all([
      earlierRows(userId),
      finishedScans(userId),
      internalUserIds(),
    ]);
    const now = new Date();
    return {
      plan: user.plan,
      paid: hasPaid(rows),
      accountAgeDays: fullDays(user.createdAt, now),
      daysOnPlan: daysOnPlan(user.plan, rows, now),
      finishedScans: scans,
      internal: internal.includes(userId),
    };
  } catch (error) {
    logFailure('the facts of a deletion were not read', error);
    return null;
  }
}

/**
 * Leaves only the day of each row of an account that goes away. The exact time
 * of a payment would lead to the order, and so to the person. Call it in the
 * transaction that deletes the account.
 */
export async function keepOnlyDays(tx: DbExecutor, userId: string): Promise<void> {
  await tx
    .update(accountHistory)
    .set({ createdAt: sql`date_trunc('day', ${accountHistory.createdAt}, 'UTC')` })
    .where(eq(accountHistory.userId, userId));
}

/** Keeps that an account went away, and the day, without its ID. */
export async function recordAccountDeleted(
  facts: DeletionFacts | null,
  by: DeletedBy,
): Promise<void> {
  if (!facts) return;
  const { plan, ...rest } = facts;
  const createdAt = new Date(Math.floor(Date.now() / DAY_MS) * DAY_MS);
  try {
    await db
      .insert(accountHistory)
      .values({ ...rest, kind: 'deleted', fromPlan: plan, detail: by, createdAt });
  } catch (error) {
    logFailure('a deletion was not stored', error);
  }
}
