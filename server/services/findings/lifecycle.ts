/**
 * What a new scan means for the findings we already had.
 *
 * This is the memory an agent needs to resume: which problems are new, which
 * came back after being fixed, which are gone, and which the user told us to
 * leave alone. It is pure, so every rule below is testable without a database.
 *
 * The rule that matters most is the one about absence. A finding missing from
 * a scan usually means it is fixed, but only if that scan actually looked for
 * it. A crawlability-only scan says nothing about content, so closing a
 * content finding on its silence would report work as done that nobody did.
 */
import type { Finding, FindingCategory, FindingStatus } from '@shared/findings/contract';
import { isAlertableRegression } from '@shared/findings/alertable';
import { AI_TRAINING_RULE, RULES } from '@shared/findings/rules';

/** The scan that produced the observations. `site` is a whole-site analysis. */
export type ScanScope = 'full' | 'content' | 'crawlability' | 'site';

/** The stored row, reduced to what the decision depends on. */
export interface StoredFindingRow {
  fingerprint: string;
  ruleId: string;
  /** Which page or site this row is about. See fingerprint.ts `targetKey`. */
  targetKey: string;
  status: FindingStatus;
  severity?: string;
  ignoredUntil?: Date | null;
  reason?: string | null;
  /** The rule version when the finding was verified. Null for rows from before it was stored. */
  verifiedRuleVersion?: number | null;
}

export type FindingEventType = 'opened' | 'reopened' | 'regressed' | 'resolved_by_scan';

export interface FindingEvent {
  fingerprint: string;
  ruleId: string;
  type: FindingEventType;
  from?: FindingStatus;
  to: FindingStatus;
  at: Date;
}

export interface FindingInsert {
  fingerprint: string;
  ruleId: string;
  status: FindingStatus;
  finding: Finding;
}

export interface StatusChange {
  fingerprint: string;
  ruleId: string;
  status: FindingStatus;
  from: FindingStatus;
}

export interface ReconcileInput {
  stored: StoredFindingRow[];
  observed: Finding[];
  scope: ScanScope;
  /** What this scan looked at. Rows about anything else are left alone. */
  targetKey: string;
  now: Date;
  /** Rules this scan has no answer for. Their rows stay open when it does not show them. */
  uncheckedRules?: ReadonlySet<string>;
  /** The same for single findings of a rule that others share. The scan does not show them. */
  undecided?: ReadonlySet<string>;
}

export interface ReconcileResult {
  inserts: FindingInsert[];
  statusChanges: StatusChange[];
  /** Fingerprints seen this scan, whose last-seen stamp should move. */
  touched: string[];
  /** Seen this scan with another severity than the stored one. */
  severityChanges: { fingerprint: string; severity: Finding['severity'] }[];
  /**
   * Verified findings that this scan checked again and did not see, from an
   * older version of their rule. Without the new version, their next real
   * regression would send no email. It is no event: nothing changed on the site.
   */
  versionUpdates: { fingerprint: string; version: number }[];
  /** Findings that came back after being confirmed fixed. Webhook-worthy. */
  regressed: Finding[];
  /** Email-worthy subset of `regressed`: see shared/findings/alertable.ts */
  alertable: Finding[];
  events: FindingEvent[];
}

const PAGE_CATEGORIES: FindingCategory[] = ['content', 'crawlability'];
const ALL_CATEGORIES: FindingCategory[] = [
  'content',
  'crawlability',
  'discovery',
  'agent_readiness',
];

/**
 * Which checks a scan of this scope actually ran. Only a finding in one of
 * these categories may be closed for being absent.
 */
export function categoriesForScope(scope: ScanScope): FindingCategory[] {
  if (scope === 'content') return ['content'];
  if (scope === 'crawlability') return ['crawlability'];
  if (scope === 'site') return ALL_CATEGORIES;
  return PAGE_CATEGORIES;
}

function ignoreHasExpired(row: StoredFindingRow, now: Date): boolean {
  return Boolean(row.ignoredUntil && row.ignoredUntil.getTime() <= now.getTime());
}

export function reconcileFindings(input: ReconcileInput): ReconcileResult {
  const { stored, observed, scope, targetKey, now, uncheckedRules, undecided } = input;

  const ranCategories = new Set(categoriesForScope(scope));
  const storedByFingerprint = new Map(stored.map((row) => [row.fingerprint, row]));
  // One problem can arrive twice: the robots.txt block of a site comes from its
  // site check and from its pages. The first is the most severe.
  const observedByFingerprint = new Map<string, Finding>();
  for (const f of observed) {
    if (!observedByFingerprint.has(f.fingerprint)) observedByFingerprint.set(f.fingerprint, f);
  }

  const result: ReconcileResult = {
    inserts: [],
    statusChanges: [],
    touched: [],
    severityChanges: [],
    versionUpdates: [],
    regressed: [],
    alertable: [],
    events: [],
  };

  const change = (row: StoredFindingRow, to: FindingStatus, type: FindingEventType) => {
    result.statusChanges.push({
      fingerprint: row.fingerprint,
      ruleId: row.ruleId,
      status: to,
      from: row.status,
    });
    result.events.push({
      fingerprint: row.fingerprint,
      ruleId: row.ruleId,
      type,
      from: row.status,
      to,
      at: now,
    });
  };

  // Seen this time.
  for (const finding of Array.from(observedByFingerprint.values())) {
    const row = storedByFingerprint.get(finding.fingerprint);

    if (!row) {
      result.inserts.push({
        fingerprint: finding.fingerprint,
        ruleId: finding.ruleId,
        status: 'open',
        finding,
      });
      result.events.push({
        fingerprint: finding.fingerprint,
        ruleId: finding.ruleId,
        type: 'opened',
        to: 'open',
        at: now,
      });
      continue;
    }

    result.touched.push(finding.fingerprint);
    if (row.severity !== finding.severity) {
      result.severityChanges.push({
        fingerprint: finding.fingerprint,
        severity: finding.severity,
      });
    }

    switch (row.status) {
      case 'verified':
        // The owner blocked training again: a new choice, and no regression.
        if (finding.ruleId === AI_TRAINING_RULE) {
          change(row, 'open', 'reopened');
          break;
        }
        // Confirmed fixed, and here it is again. That is a regression, and the
        // one transition worth waking somebody up for.
        change(row, 'regressed', 'regressed');
        result.regressed.push(finding);
        if (
          isAlertableRegression({
            ruleId: finding.ruleId,
            severity: finding.severity,
            verifiedRuleVersion: row.verifiedRuleVersion,
          })
        ) {
          result.alertable.push(finding);
        }
        break;
      case 'fixed_pending':
        // Someone said they fixed it and the scan disagrees. It was never
        // confirmed, so this is a reopen rather than a regression.
        change(row, 'open', 'reopened');
        break;
      case 'ignored':
        // An ignore holds until it expires, however often we see the problem.
        if (ignoreHasExpired(row, now)) change(row, 'open', 'reopened');
        break;
      default:
        // Already open or already regressed: nothing new to say.
        break;
    }
  }

  // Not seen this time.
  for (const row of stored) {
    if (observedByFingerprint.has(row.fingerprint)) continue;

    // A scan of one page says nothing about any other page. Findings are
    // grouped per site, so without this a scan of /pricing would find every
    // /about finding "absent" and close it, and the next scan of /about would
    // then read as a regression and page the client. The query below only
    // loads this target's rows; this is the guarantee, not the optimization.
    if (row.targetKey !== targetKey) continue;

    if (row.status === 'ignored') continue;

    const rule = RULES[row.ruleId];
    // An unknown rule id (retired, or written by a newer deploy) is not
    // evidence of anything, so leave the row alone.
    if (!rule || !ranCategories.has(rule.category)) continue;

    if (uncheckedRules?.has(row.ruleId) || undecided?.has(row.fingerprint)) continue;

    if (row.status === 'verified') {
      if ((row.verifiedRuleVersion ?? 1) !== rule.version) {
        result.versionUpdates.push({ fingerprint: row.fingerprint, version: rule.version });
      }
      continue;
    }

    change(row, 'verified', 'resolved_by_scan');
  }

  return result;
}
