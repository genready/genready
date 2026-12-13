import { describe, it, expect } from 'vitest';
import { isAlertableRegression, ruleVersion } from './alertable';
import { RULES, type Rule } from './rules';

const BLOCKED = 'crawl.robots.ai_blocked';

describe('isAlertableRegression', () => {
  it('alerts on a high regression of a rule at the verified version', () => {
    expect(
      isAlertableRegression({ ruleId: BLOCKED, severity: 'high', verifiedRuleVersion: 1 }),
    ).toBe(true);
  });

  it('alerts on a critical regression', () => {
    expect(
      isAlertableRegression({ ruleId: BLOCKED, severity: 'critical', verifiedRuleVersion: 1 }),
    ).toBe(true);
  });

  it('does not alert on medium or low', () => {
    expect(
      isAlertableRegression({ ruleId: BLOCKED, severity: 'medium', verifiedRuleVersion: 1 }),
    ).toBe(false);
    expect(
      isAlertableRegression({ ruleId: BLOCKED, severity: 'low', verifiedRuleVersion: 1 }),
    ).toBe(false);
  });

  it('does not alert on a judgment rule', () => {
    expect(RULES['content.entities.thin'].determinism).toBe('judgment');
    expect(
      isAlertableRegression({
        ruleId: 'content.entities.thin',
        severity: 'high',
        verifiedRuleVersion: 1,
      }),
    ).toBe(false);
  });

  it('does not alert on loading speed, which varies from scan to scan', () => {
    expect(RULES['crawl.speed.slow'].determinism).not.toBe('judgment');
    expect(
      isAlertableRegression({
        ruleId: 'crawl.speed.slow',
        severity: 'high',
        verifiedRuleVersion: 1,
      }),
    ).toBe(false);
  });

  it('counts a null verified version as 1', () => {
    expect(
      isAlertableRegression({ ruleId: BLOCKED, severity: 'high', verifiedRuleVersion: null }),
    ).toBe(true);
  });

  it('counts an undefined verified version as 1', () => {
    expect(
      isAlertableRegression({ ruleId: BLOCKED, severity: 'high', verifiedRuleVersion: undefined }),
    ).toBe(true);
  });

  it('does not alert when the rule version changed since verification', () => {
    const bumped: Record<string, Rule> = {
      ...RULES,
      [BLOCKED]: { ...RULES[BLOCKED], version: 2 },
    };
    expect(
      isAlertableRegression({ ruleId: BLOCKED, severity: 'high', verifiedRuleVersion: 1 }, bumped),
    ).toBe(false);
    expect(
      isAlertableRegression({ ruleId: BLOCKED, severity: 'high', verifiedRuleVersion: 2 }, bumped),
    ).toBe(true);
  });

  it('does not alert on an unknown rule id', () => {
    expect(
      isAlertableRegression({ ruleId: 'no.such.rule', severity: 'high', verifiedRuleVersion: 1 }),
    ).toBe(false);
  });
});

describe('ruleVersion', () => {
  it('returns the rule version', () => {
    expect(ruleVersion(BLOCKED)).toBe(RULES[BLOCKED].version);
  });

  it('returns 1 for an unknown rule id', () => {
    expect(ruleVersion('no.such.rule')).toBe(1);
  });
});

describe('RULES versions', () => {
  it('gives every rule an integer version of at least 1', () => {
    for (const r of Object.values(RULES)) {
      expect(Number.isInteger(r.version), r.id).toBe(true);
      expect(r.version, r.id).toBeGreaterThanOrEqual(1);
    }
  });
});
