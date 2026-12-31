/**
 * Deletes accounts that the WordPress plugin made and nobody claimed in 30
 * days (spec 8.5). The set-password email promises it, so this runs whether
 * or not WP_ANON_ONBOARDING is on. Start-up and every 24 hours, at most 100
 * accounts a run. Not cluster-safe, like the other start-up jobs: PM2 runs
 * one process.
 */
import fs from 'fs/promises';
import path from 'path';
import { TransactionRollbackError, and, eq, is, isNull, lt, type SQL } from 'drizzle-orm';
import { db } from '../db';
import type { DbExecutor } from '../dbExecutor';
import { users } from '@shared/schemas/auth';
import { appEvents } from '@shared/schemas/analytics';
import {
  checkRenewingSubscription,
  deleteAccount,
  deleteBillingCustomer,
  revokeAllSubscriptions,
  type SubscriptionCheck,
} from '../services/accountDeletion';
import { keepOnlyDays, readDeletionFacts, recordAccountDeleted } from '../services/accountHistory';
import { removeCachedPdfsForUser } from '../utils/pdfCache';
import {
  purgeExpiredScanTokens,
  scanTokenCutoff,
} from '../services/wpOnboarding/anonymousScanStore';
import { isSelfHosted } from '../selfHost/mode';
import { errorText } from '../utils/logSafeError';

export const UNCLAIMED_TTL_MS = 30 * 24 * 60 * 60 * 1000;
export const MAX_DELETIONS_PER_RUN = 100;
const RUN_EVERY_MS = 24 * 60 * 60 * 1000;
const LOG_PREFIX = '[unclaimed-cleanup]';

/** Every condition of spec 8.5 step 1. The delete repeats them all. */
export function unclaimedAccountWhere(cutoff: Date): SQL {
  return and(
    eq(users.createdVia, 'wordpress'),
    isNull(users.claimedAt),
    isNull(users.password),
    isNull(users.googleId),
    eq(users.plan, 'free'),
    eq(users.role, 'user'),
    lt(users.createdAt, cutoff),
  ) as SQL;
}

export function unclaimedCandidatesQuery(
  executor: DbExecutor,
  cutoff: Date,
  limit: number = MAX_DELETIONS_PER_RUN,
) {
  return executor
    .select({ id: users.id, avatar: users.avatar, brandLogo: users.brandLogo })
    .from(users)
    .where(unclaimedAccountWhere(cutoff))
    .orderBy(users.createdAt)
    .limit(limit);
}

export function unclaimedDeleteQuery(executor: DbExecutor, userId: string, cutoff: Date) {
  return executor
    .delete(users)
    .where(and(eq(users.id, userId), unclaimedAccountWhere(cutoff)))
    .returning({ id: users.id });
}

/**
 * Like storage.deleteUser: app_events first, then the user, in one
 * transaction. The user delete repeats every condition, so a claim a moment
 * ago finds no row; the transaction then rolls back and the account stays.
 */
async function deleteUnclaimedRows(userId: string, cutoff: Date): Promise<boolean> {
  const facts = await readDeletionFacts(userId);
  try {
    await db.transaction(async (tx) => {
      await tx.delete(appEvents).where(eq(appEvents.userId, userId));
      await keepOnlyDays(tx, userId);
      const gone = await unclaimedDeleteQuery(tx, userId, cutoff);
      if (gone.length !== 1) tx.rollback();
    });
  } catch (error) {
    // Not instanceof: under tsx the error can come from a second copy of drizzle.
    if (is(error, TransactionRollbackError)) return false;
    throw error;
  }
  await recordAccountDeleted(facts, 'unclaimed');
  return true;
}

export interface CleanupCandidate {
  id: string;
  avatar: string | null;
  brandLogo: string | null;
}

export interface UnclaimedCleanupDeps {
  findCandidates(cutoff: Date, limit: number): Promise<CleanupCandidate[]>;
  checkBilling(userId: string): Promise<SubscriptionCheck>;
  revokeSubscriptions(userId: string): Promise<unknown>;
  deleteBillingCustomer(userId: string): Promise<unknown>;
  deleteRows(userId: string, cutoff: Date): Promise<boolean>;
  removeFile(relativePath: string): Promise<void>;
  removeCachedPdfs(userId: string): Promise<void>;
  purgeScanTokens(cutoff: Date): Promise<number>;
  log(message: string): void;
}

export const defaultCleanupDeps: UnclaimedCleanupDeps = {
  findCandidates: (cutoff, limit) => unclaimedCandidatesQuery(db, cutoff, limit),
  checkBilling: (userId) => checkRenewingSubscription(userId, undefined, { ignoreFree: true }),
  revokeSubscriptions: (userId) => revokeAllSubscriptions(userId),
  deleteBillingCustomer: (userId) => deleteBillingCustomer(userId),
  deleteRows: deleteUnclaimedRows,
  removeFile: (relativePath) => fs.unlink(path.join(process.cwd(), relativePath)),
  removeCachedPdfs: (userId) => removeCachedPdfsForUser(userId),
  purgeScanTokens: purgeExpiredScanTokens,
  log: (message) => console.log(message),
};

export interface CleanupReport {
  deleted: string[];
  kept: string[];
  skipped: string[];
  scanTokensRemoved: number;
}

async function cleanOne(
  user: CleanupCandidate,
  cutoff: Date,
  deps: UnclaimedCleanupDeps,
  report: CleanupReport,
): Promise<void> {
  // The billing steps of the self-serve delete (server/routes/account.ts).
  try {
    if ((await deps.checkBilling(user.id)) === 'renewing') {
      report.skipped.push(user.id);
      deps.log(`${LOG_PREFIX} ${user.id} has a renewing subscription, skipped`);
      return;
    }
    await deps.revokeSubscriptions(user.id);
    await deps.deleteBillingCustomer(user.id);
  } catch (error) {
    report.skipped.push(user.id);
    deps.log(
      `${LOG_PREFIX} billing step failed for ${user.id}, retry next run: ${errorText(error)}`,
    );
    return;
  }
  try {
    await deleteAccount(user, {
      deleteUserRows: (id) => deps.deleteRows(id, cutoff),
      removeFile: deps.removeFile,
      removeCachedPdfs: deps.removeCachedPdfs,
      // An account that a plugin made and nobody claimed has no team and no Cloudflare.
      listMemberships: async () => [],
      afterOwnerDeleted: async () => {},
      revokeCloudflareApprovals: async () => {},
      // deleteUnclaimedRows keeps the deletion.
      readHistoryFacts: async () => null,
      recordDeleted: async () => {},
    });
    report.deleted.push(user.id);
  } catch (error) {
    // No row: claimed a moment ago. Or a database error: retry next run.
    report.kept.push(user.id);
    deps.log(`${LOG_PREFIX} ${user.id} not deleted, kept: ${errorText(error)}`);
  }
}

const idList = (list: string[]) => (list.length ? list.join(', ') : 'none');

export async function runUnclaimedAccountCleanup(
  now: Date = new Date(),
  deps: UnclaimedCleanupDeps = defaultCleanupDeps,
): Promise<CleanupReport> {
  const cutoff = new Date(now.getTime() - UNCLAIMED_TTL_MS);
  const report: CleanupReport = { deleted: [], kept: [], skipped: [], scanTokensRemoved: 0 };
  // A self-hosted copy never deletes an account on its own.
  const candidates = isSelfHosted() ? [] : await deps.findCandidates(cutoff, MAX_DELETIONS_PER_RUN);
  for (const user of candidates.slice(0, MAX_DELETIONS_PER_RUN)) {
    await cleanOne(user, cutoff, deps, report);
  }
  // Log the accounts before the token purge, so a purge failure cannot hide
  // which accounts this run deleted.
  deps.log(
    `${LOG_PREFIX} deleted ${report.deleted.length} (${idList(report.deleted)}), ` +
      `kept ${report.kept.length} (${idList(report.kept)}), ` +
      `skipped ${report.skipped.length} (${idList(report.skipped)})`,
  );
  report.scanTokensRemoved = await deps.purgeScanTokens(scanTokenCutoff(now));
  deps.log(`${LOG_PREFIX} scan tokens removed ${report.scanTokensRemoved}`);
  return report;
}

let running = false;

/** One run at a time, like the scheduled-scans job. Null when skipped. */
export async function runUnclaimedCleanupGuarded(
  deps: UnclaimedCleanupDeps = defaultCleanupDeps,
): Promise<CleanupReport | null> {
  if (running) {
    deps.log(`${LOG_PREFIX} previous run still in progress, skipped`);
    return null;
  }
  running = true;
  try {
    return await runUnclaimedAccountCleanup(new Date(), deps);
  } finally {
    running = false;
  }
}

export function startUnclaimedAccountCleanupSchedule(): NodeJS.Timeout {
  const tick = () =>
    void runUnclaimedCleanupGuarded().catch((err) =>
      console.error(`${LOG_PREFIX} run failed:`, errorText(err)),
    );
  tick();
  return setInterval(tick, RUN_EVERY_MS);
}
