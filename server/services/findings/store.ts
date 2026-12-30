/**
 * Where finding state is kept, and the only place it changes.
 *
 * The decisions live in lifecycle.ts, which is pure. This module does the
 * reading and writing, and it is deliberately thin: everything interesting is
 * already tested without a database.
 *
 * Two rules keep this cheap. A scan reads and writes only its own target, so
 * reconciling a page does not get slower as the site grows. And a scan's
 * writes are batched into one transaction, so a 20-finding page costs a
 * handful of round trips rather than one per finding.
 */
import { and, eq, inArray, like } from 'drizzle-orm';
import { db } from '../../db';
import { findings, type FindingRow } from '@shared/schemas/findings';
import type { Finding, FindingStatus } from '@shared/findings/contract';
import { findVerifiedDomainForUrl } from '../domainService';
import { targetKey } from './fingerprint';
import { ruleVersionSql } from './ruleVersionSql';
import {
  reconcileFindings,
  type ReconcileResult,
  type ScanScope,
  type StoredFindingRow,
} from './lifecycle';

/** Who a finding belongs to: a monitored domain where there is one, else the origin. */
export function ownerKeyForDomain(domainId: string): string {
  return `domain:${domainId}`;
}

export function ownerKeyForOrigin(url: string): string {
  try {
    return `origin:${new URL(url).origin.toLowerCase()}`;
  } catch {
    return `origin:${url.trim().toLowerCase()}`;
  }
}

/**
 * A page belonging to a monitored domain groups under that domain, so a
 * one-off scan and a site analysis of the same page share one history.
 */
export async function resolveOwnerKey(userId: string, url: string): Promise<string> {
  const domain = await findVerifiedDomainForUrl(userId, url);
  return domain ? ownerKeyForDomain(domain.id) : ownerKeyForOrigin(url);
}

/**
 * Everything we know about one page (or one site), and nothing about any
 * other. Served by idx_findings_owner_target.
 */
export async function loadFindingRowsForTarget(
  userId: string,
  ownerKey: string,
  target: string,
): Promise<FindingRow[]> {
  return db
    .select()
    .from(findings)
    .where(
      and(
        eq(findings.userId, userId),
        eq(findings.ownerKey, ownerKey),
        eq(findings.targetKey, targetKey(target)),
      ),
    );
}

function toStoredRow(row: FindingRow): StoredFindingRow {
  return {
    fingerprint: row.fingerprint,
    ruleId: row.ruleId,
    targetKey: row.targetKey,
    status: row.status as FindingStatus,
    severity: row.severity,
    ignoredUntil: row.ignoredUntil,
    reason: row.reason,
    verifiedRuleVersion: row.verifiedRuleVersion,
  };
}

/**
 * Put what we know onto the findings a scan just produced. A page scanned before
 * its site was added has rows under both owners: the one seen last counts.
 */
export function attachState(items: Finding[], rows: FindingRow[]): Finding[] {
  const bySeen = [...rows].sort((a, b) => a.lastSeenAt.getTime() - b.lastSeenAt.getTime());
  const byFingerprint = new Map(bySeen.map((row) => [row.fingerprint, row]));

  return items.map((finding) => {
    const row = byFingerprint.get(finding.fingerprint);
    if (!row) return finding;

    return {
      ...finding,
      state: {
        status: row.status as FindingStatus,
        ...(row.reason ? { reason: row.reason } : {}),
        ...(row.lastVerifiedAt ? { lastVerifiedAt: row.lastVerifiedAt.toISOString() } : {}),
        firstSeenAt: row.firstSeenAt.toISOString(),
      },
    };
  });
}

/**
 * State for a specific set of findings, in one indexed query.
 *
 * Matching on fingerprint rather than resolving the owner key keeps the report
 * read path to a single lookup; scoping to the user is what makes it safe.
 */
export async function loadStateForFindings(
  userId: string,
  items: Finding[],
): Promise<FindingRow[]> {
  const fingerprints = items.map((f) => f.fingerprint);
  if (fingerprints.length === 0) return [];

  return db
    .select()
    .from(findings)
    .where(and(eq(findings.userId, userId), inArray(findings.fingerprint, fingerprints)));
}

/**
 * Add what we already knew to a payload that carries findings: whether each
 * one is new, was fixed and came back, or was ignored on purpose.
 *
 * One indexed read, and a failure here must never stop someone reading their
 * report or fix plan, so the payload comes back untouched instead.
 */
export async function withFindingState<T extends { findings?: unknown }>(
  userId: string,
  payload: T,
): Promise<T> {
  const items = payload.findings;
  if (!Array.isArray(items) || items.length === 0) return payload;

  try {
    const rows = await loadStateForFindings(userId, items as Finding[]);
    return { ...payload, findings: attachState(items as Finding[], rows) };
  } catch (error: any) {
    console.warn('[API] Finding state lookup failed:', error?.message || error);
    return payload;
  }
}

export interface RecordScanInput {
  userId: string;
  ownerKey: string;
  /**
   * What the scan looked at: the normalized page URL, or `siteTarget(origin)`
   * for a site analysis. This is the same target the fingerprints were built
   * from, and it is what confines the scan to its own rows.
   */
  target: string;
  observed: Finding[];
  scope: ScanScope;
  /** See uncheckedRules.ts. */
  uncheckedRules?: ReadonlySet<string>;
  undecided?: ReadonlySet<string>;
  reportId?: string;
  now?: Date;
}

function groupFingerprints<T extends { fingerprint: string }, K>(
  items: readonly T[],
  keyOf: (item: T) => K,
): Map<K, string[]> {
  const groups = new Map<K, string[]>();
  for (const item of items) {
    const key = keyOf(item);
    groups.set(key, [...(groups.get(key) ?? []), item.fingerprint]);
  }
  return groups;
}

/**
 * Fold one scan into the stored state and return what changed, so a caller can
 * fire webhooks for regressions without re-deriving them.
 */
export async function recordScan(input: RecordScanInput): Promise<ReconcileResult> {
  const now = input.now ?? new Date();
  const tk = targetKey(input.target);
  const rows = await loadFindingRowsForTarget(input.userId, input.ownerKey, input.target);

  const result = reconcileFindings({
    stored: rows.map(toStoredRow),
    observed: input.observed,
    scope: input.scope,
    targetKey: tk,
    now,
    uncheckedRules: input.uncheckedRules,
    undecided: input.undecided,
  });

  const seenStamp = {
    lastSeenAt: now,
    lastSeenReportId: input.reportId ?? null,
    updatedAt: now,
  };

  const hasWork =
    result.inserts.length > 0 ||
    result.touched.length > 0 ||
    result.statusChanges.length > 0 ||
    result.versionUpdates.length > 0;
  if (!hasWork) return result;

  const rowsOf = (fingerprints: string[]) =>
    and(
      eq(findings.userId, input.userId),
      eq(findings.ownerKey, input.ownerKey),
      inArray(findings.fingerprint, fingerprints),
    );

  await db.transaction(async (tx) => {
    if (result.inserts.length > 0) {
      await tx
        .insert(findings)
        .values(
          result.inserts.map(({ finding, status }) => ({
            userId: input.userId,
            ownerKey: input.ownerKey,
            fingerprint: finding.fingerprint,
            targetKey: tk,
            ruleId: finding.ruleId,
            metric: finding.metric,
            category: finding.category,
            severity: finding.severity,
            status,
            scopeLevel: finding.scope.level,
            primaryUrl: finding.scope.urls[0] ?? null,
            firstSeenAt: now,
            ...seenStamp,
          })),
        )
        // Two scans of one page can race on the single app process's event
        // loop; the unique index is the arbiter and the later one just moves
        // the stamp.
        .onConflictDoUpdate({
          target: [findings.userId, findings.ownerKey, findings.fingerprint],
          set: seenStamp,
        });
    }

    if (result.touched.length > 0) {
      await tx.update(findings).set(seenStamp).where(rowsOf(result.touched));
    }

    // Statuses come in a handful of kinds, so group them: one statement per
    // status rather than one per finding.
    const byStatus = groupFingerprints(result.statusChanges, (c) => c.status);
    for (const [status, fingerprints] of byStatus) {
      await tx
        .update(findings)
        .set({
          status,
          updatedAt: now,
          ...(status === 'verified'
            ? { lastVerifiedAt: now, verifiedRuleVersion: ruleVersionSql(findings.ruleId) }
            : {}),
          ...(status === 'regressed' ? { regressedAt: now } : {}),
        })
        .where(rowsOf(fingerprints));
    }

    // The regression email filters site runs on the stored severity, and the
    // portal lists it, so it must be what we see now.
    const bySeverity = groupFingerprints(result.severityChanges, (c) => c.severity);
    for (const [severity, fingerprints] of bySeverity) {
      await tx.update(findings).set({ severity }).where(rowsOf(fingerprints));
    }

    const byVersion = groupFingerprints(result.versionUpdates, (u) => u.version);
    for (const [verifiedRuleVersion, fingerprints] of byVersion) {
      await tx.update(findings).set({ verifiedRuleVersion }).where(rowsOf(fingerprints));
    }
  });

  return result;
}

/**
 * Write down what a verification proved.
 *
 * Verify is the source of truth in the loop: it is the only thing that earns
 * `verified`, which is why the PATCH endpoint refuses to set it by hand. A
 * check that still fails demotes a claimed fix back to open, and nothing else:
 * an ignored finding stays ignored, and a finding already open or regressed
 * has nothing new to say.
 */
export async function applyVerification(input: {
  userId: string;
  verified: string[];
  stillFailing: string[];
}): Promise<void> {
  const now = new Date();

  if (input.verified.length > 0) {
    await db
      .update(findings)
      .set({
        status: 'verified',
        lastVerifiedAt: now,
        verifiedRuleVersion: ruleVersionSql(findings.ruleId),
        updatedAt: now,
      })
      .where(and(eq(findings.userId, input.userId), inArray(findings.fingerprint, input.verified)));
  }

  if (input.stillFailing.length > 0) {
    await db
      .update(findings)
      .set({ status: 'open', updatedAt: now })
      .where(
        and(
          eq(findings.userId, input.userId),
          inArray(findings.fingerprint, input.stillFailing),
          eq(findings.status, 'fixed_pending'),
        ),
      );
  }
}

export interface SetStatusInput {
  userId: string;
  /** The `${ruleId}~${fingerprint prefix}` id an agent holds, or a raw fingerprint. */
  findingId: string;
  status: FindingStatus;
  reason?: string;
  ignoredUntil?: Date | null;
  apiKeyId?: string;
  /**
   * Veto a matched finding. A finding it refuses reads as one that does not
   * exist, which is what a one-site credential must see for other sites.
   */
  allow?: (row: FindingRow) => boolean;
}

/**
 * The hash prefix an agent-facing finding id carries after the tilde.
 *
 * A fingerprint body is hex, so anything else is not an id we issued. Checking
 * that here also keeps LIKE wildcards out of the query below.
 */
export function fingerprintPrefix(findingId: string): string | null {
  const afterTilde = findingId.includes('~') ? findingId.split('~')[1] : findingId;
  const hex = (afterTilde.startsWith('fp1:') ? afterTilde.slice(4) : afterTilde).toLowerCase();
  if (!/^[0-9a-f]{8,64}$/.test(hex)) return null;
  return `fp1:${hex}`;
}

/**
 * Hand-set a status: an agent marking work done, or a user silencing a finding
 * they have decided not to act on.
 */
export async function setFindingStatus(input: SetStatusInput): Promise<FindingRow | null> {
  const prefix = fingerprintPrefix(input.findingId);
  if (!prefix) return null;

  // The id an agent holds carries only the first 16 characters of the hash, so
  // match on the prefix in the database rather than reading every row the user
  // owns into memory. Scoped to this user, so a prefix collision cannot reach
  // someone else's finding. Two matches means the id is ambiguous.
  const matches = await db
    .select()
    .from(findings)
    .where(and(eq(findings.userId, input.userId), like(findings.fingerprint, `${prefix}%`)))
    .limit(2);

  if (matches.length !== 1) return null;
  const row = matches[0];
  if (input.allow && !input.allow(row)) return null;

  const now = new Date();
  const [updated] = await db
    .update(findings)
    .set({
      status: input.status,
      reason: input.reason ?? null,
      ignoredUntil: input.ignoredUntil ?? null,
      updatedByApiKeyId: input.apiKeyId ?? null,
      updatedAt: now,
      ...(input.status === 'verified'
        ? { lastVerifiedAt: now, verifiedRuleVersion: ruleVersionSql(findings.ruleId) }
        : {}),
    })
    .where(eq(findings.id, row.id))
    .returning();

  return updated ?? null;
}
