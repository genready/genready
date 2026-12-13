/**
 * The noise filter for the regression email.
 *
 * A regressed finding may be emailed only when it is severe, the rule is not a
 * judgment call or excluded, and the rule has not changed since the finding
 * was verified.
 *
 * Pure module: no node built-ins. `rules.ts` is imported by the browser bundle.
 */
import { RULES, type Rule } from './rules';

const ALERTABLE_SEVERITIES: ReadonlySet<string> = new Set(['critical', 'high']);

/** Response time varies between scans, so one slow response would send a false alert. */
export const EMAIL_EXCLUDED_RULES: ReadonlySet<string> = new Set(['crawl.speed.slow']);

/** The rule's version. An unknown rule id counts as version 1. */
export function ruleVersion(ruleId: string): number {
  return RULES[ruleId]?.version ?? 1;
}

export interface AlertableRegressionInput {
  ruleId: string;
  severity: string;
  /** The rule version when the finding was verified. Null or undefined counts as 1. */
  verifiedRuleVersion: number | null | undefined;
}

export function isAlertableRegression(
  input: AlertableRegressionInput,
  rules: Record<string, Rule> = RULES,
): boolean {
  const rule = rules[input.ruleId];
  if (!rule) return false;
  if (EMAIL_EXCLUDED_RULES.has(input.ruleId)) return false;
  if (!ALERTABLE_SEVERITIES.has(input.severity)) return false;
  if (rule.determinism === 'judgment') return false;
  return rule.version === (input.verifiedRuleVersion ?? 1);
}
