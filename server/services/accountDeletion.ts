import fs from 'fs/promises';
import path from 'path';
import { storage } from '../storage';
import { deleteCustomerByExternalId, getCustomerState, revokeSubscription } from './polarService';
import { withKeyLock } from '../utils/keyedLock';
import { removeCachedPdfsForUser } from '../utils/pdfCache';
import { agencyName } from '../utils/pdfBranding';
import type { MembershipRow } from '../ee/membership';
import {
  readDeletionFacts,
  recordAccountDeleted,
  type DeletedBy,
  type DeletionFacts,
} from './accountHistory';

/**
 * Self-serve account deletion (Profile > Account > Delete account).
 *
 * Terms, Privacy and Refund all promise that a person can delete their account
 * and its data from settings. This is that promise: one row delete that
 * cascades through every table holding their data (verified against the
 * production catalog, 2026-09-27), then their uploaded files and cached PDFs.
 *
 * A subscription that will renew blocks deletion. Deleting the account would
 * leave Polar charging a card for an account that no longer exists, so the
 * person cancels in the billing portal first (Kris's call, 2026-09-27).
 *
 * A €0 Free-plan subscription can't charge, so both routes ignore it in the
 * check (ignoreFree) and revoke whatever is left before the rows go, so
 * nothing keeps renewing in Polar for a deleted account. Only an admin can
 * also cancel a paid subscription as part of the delete (Kris's call,
 * 2026-10-03).
 */

export type SubscriptionCheck = 'none' | 'renewing';

interface BillingSubscription {
  id?: string;
  status?: string;
  cancelAtPeriodEnd?: boolean;
  /** Price per period in minor units. Missing is treated as chargeable. */
  amount?: number;
}

export type BillingLookup = (
  userId: string,
) => Promise<{ activeSubscriptions?: BillingSubscription[] | null }>;

function isNotFound(error: unknown): boolean {
  const e = error as { statusCode?: number; status?: number } | null;
  return e?.statusCode === 404 || e?.status === 404;
}

async function polarLookup(userId: string): Promise<{
  activeSubscriptions?: BillingSubscription[] | null;
}> {
  // Without a token there is no billing to check in development. Production
  // always has one; if it ever goes missing there, fail closed instead.
  if (!process.env.POLAR_ACCESS_TOKEN && process.env.NODE_ENV !== 'production') {
    return { activeSubscriptions: [] };
  }
  return getCustomerState(userId);
}

/**
 * Whether the person has a subscription that will charge them again.
 * A customer Polar has never seen has none. Any other lookup failure throws,
 * so the caller refuses to delete rather than guessing.
 */
export async function checkRenewingSubscription(
  userId: string,
  lookup: BillingLookup = polarLookup,
  { ignoreFree = false }: { ignoreFree?: boolean } = {},
): Promise<SubscriptionCheck> {
  try {
    const state = await lookup(userId);
    const renewing = (state.activeSubscriptions ?? []).some(
      (subscription) =>
        !subscription.cancelAtPeriodEnd &&
        subscription.status !== 'canceled' &&
        !(ignoreFree && subscription.amount === 0),
    );
    return renewing ? 'renewing' : 'none';
  } catch (error) {
    if (isNotFound(error)) return 'none';
    throw error;
  }
}

export type SubscriptionRevoker = (subscriptionId: string) => Promise<unknown>;

async function polarRevoke(subscriptionId: string): Promise<unknown> {
  if (!process.env.POLAR_ACCESS_TOKEN && process.env.NODE_ENV !== 'production') return;
  return revokeSubscription(subscriptionId);
}

/**
 * Revoke every subscription the person still has, so nothing renews once the
 * account is gone. Returns how many were revoked. A customer Polar has never
 * seen has none; any other failure throws, so the caller can refuse to delete
 * instead of leaving a subscription billing a deleted account.
 */
export async function revokeAllSubscriptions(
  userId: string,
  lookup: BillingLookup = polarLookup,
  revoke: SubscriptionRevoker = polarRevoke,
): Promise<number> {
  let subscriptions: BillingSubscription[];
  try {
    subscriptions = (await lookup(userId)).activeSubscriptions ?? [];
  } catch (error) {
    if (isNotFound(error)) return 0;
    throw error;
  }
  const ids = subscriptions.flatMap((subscription) => (subscription.id ? [subscription.id] : []));
  for (const id of ids) await revoke(id);
  return ids.length;
}

export type CustomerRemover = (userId: string) => Promise<unknown>;

async function polarDeleteCustomer(userId: string): Promise<unknown> {
  if (!process.env.POLAR_ACCESS_TOKEN && process.env.NODE_ENV !== 'production') return;
  return deleteCustomerByExternalId(userId);
}

/**
 * Delete the person's Polar customer. Polar matches checkout customers by
 * email and never lets an external_id change, so a customer left behind keeps
 * the deleted user's id: the next account registered with that email pays into
 * a subscription whose webhooks name nobody, and is never upgraded (2026-10-03).
 * Returns whether there was a customer. Any failure other than "never seen"
 * throws, so the caller can refuse to delete.
 */
export async function deleteBillingCustomer(
  userId: string,
  remove: CustomerRemover = polarDeleteCustomer,
): Promise<boolean> {
  try {
    await remove(userId);
    return true;
  } catch (error) {
    if (isNotFound(error)) return false;
    throw error;
  }
}

const UPLOAD_PREFIXES = ['/attached_assets/uploads/avatars/', '/attached_assets/uploads/logos/'];

/**
 * The repo-relative file behind an avatar or brand-logo URL we stored, or null
 * for anything else (a Google profile photo, a path that tries to escape).
 */
export function uploadedFilePath(url: string | null | undefined): string | null {
  const clean = (url ?? '').split('?')[0];
  const prefix = UPLOAD_PREFIXES.find((p) => clean.startsWith(p));
  if (!prefix) return null;
  const name = clean.slice(prefix.length);
  if (!name || name.includes('/') || name.includes('\\') || name.startsWith('.')) return null;
  return clean.slice(1);
}

export interface AccountDeletionDeps {
  deleteUserRows(userId: string): Promise<boolean>;
  removeFile(relativePath: string): Promise<void>;
  removeCachedPdfs(userId: string): Promise<void>;
  /** The team and the client logins of the account, read before the rows go. */
  listMemberships(ownerId: string): Promise<MembershipRow[]>;
  /** Ends the access of the team and emails it, after the rows went. */
  afterOwnerDeleted(agencyName: string, rows: readonly MembershipRow[]): Promise<void>;
  /** Ends the access to the person's Cloudflare accounts. Needs the rows: they hold the tokens. */
  revokeCloudflareApprovals(userId: string): Promise<void>;
  /** The plan, the age and the use of the account, read before the rows go. Never rejects. */
  readHistoryFacts(userId: string): Promise<DeletionFacts | null>;
  /** Keeps that an account went away, without its ID. */
  recordDeleted(facts: DeletionFacts | null, by: DeletedBy): Promise<void>;
}

const defaultDeps: AccountDeletionDeps = {
  deleteUserRows: (userId) => storage.deleteUser(userId),
  removeFile: (relativePath) => fs.unlink(path.join(process.cwd(), relativePath)),
  removeCachedPdfs: (userId) => removeCachedPdfsForUser(userId),
  // Loaded when needed: the team code pulls in the mail and key services.
  listMemberships: async (ownerId) => (await import('../ee/membership')).listMemberships(ownerId),
  afterOwnerDeleted: async (name, rows) =>
    (await import('../ee/membership')).afterOwnerDeleted(name, rows),
  revokeCloudflareApprovals: async (userId) =>
    (await import('./aiBots/connections')).revokeAllApprovals(userId),
  readHistoryFacts: readDeletionFacts,
  recordDeleted: recordAccountDeleted,
};

/** How long a deletion waits for Cloudflare. The revokes go on in the background after it. */
const CLOUDFLARE_LIMIT_MS = 10_000;

/** Best effort: a failure or a slow Cloudflare must not stop the deletion. */
async function revokeCloudflare(userId: string, deps: AccountDeletionDeps): Promise<void> {
  let timer: NodeJS.Timeout | undefined;
  const limit = new Promise<never>((_resolve, reject) => {
    const tooSlow = Object.assign(new Error('Cloudflare is too slow'), { name: 'TimeoutError' });
    timer = setTimeout(() => reject(tooSlow), CLOUDFLARE_LIMIT_MS);
  });
  try {
    await Promise.race([deps.revokeCloudflareApprovals(userId), limit]);
  } catch (err) {
    const name = err instanceof Error ? err.name : 'unknown';
    console.error(`[account-deletion] Cloudflare revoke failed for user ${userId}: ${name}`);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Delete the account. Before the rows go, only the Cloudflare approvals end,
 * because the rows hold their tokens. If the row delete then fails, nothing
 * else is touched and the person still has a working account, but must connect
 * Cloudflare again. Leftover files are cleaned up best-effort, since a stray
 * avatar must not turn a completed deletion into an error the person cannot
 * act on.
 */
export async function deleteAccount(
  user: {
    id: string;
    name?: string | null;
    brandName?: string | null;
    avatar?: string | null;
    brandLogo?: string | null;
  },
  deps: AccountDeletionDeps = defaultDeps,
  by: DeletedBy = 'self',
): Promise<void> {
  // The team rows go with the user row, so read them first.
  // A failed read must not block deletion: the foreign key cascade still ends
  // the access, and at worst the members miss the owner_deleted email.
  let team: MembershipRow[] = [];
  try {
    team = await deps.listMemberships(user.id);
  } catch (err) {
    const name = err instanceof Error ? err.name : 'unknown';
    console.error(`[account-deletion] team read failed for owner ${user.id}: ${name}`);
  }
  const agency = agencyName(user);

  await revokeCloudflare(user.id, deps);
  // The routes end the subscription first, and Polar tells us about it at any
  // moment from then on. Under the locks of storePlan and of the history the end
  // of the plan is in one row: before this in that of the webhook, after it here.
  await withKeyLock(`plan:${user.id}`, () =>
    withKeyLock(`history:${user.id}`, async () => {
      const facts = await deps.readHistoryFacts(user.id);
      const deleted = await deps.deleteUserRows(user.id);
      if (!deleted) throw new Error(`Account ${user.id} was not deleted`);
      await deps.recordDeleted(facts, by).catch(() => {});
    }),
  );

  // The account is gone. A failed notice must not turn that into an error.
  try {
    await deps.afterOwnerDeleted(agency, team);
  } catch {
    console.error(`[account-deletion] team follow-up failed for owner ${user.id}`);
  }

  for (const url of [user.avatar, user.brandLogo]) {
    const file = uploadedFilePath(url);
    if (file) await deps.removeFile(file).catch(() => {});
  }
  await deps.removeCachedPdfs(user.id).catch(() => {});
}
