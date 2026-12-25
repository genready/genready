import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { isAgencyPlan } from '@shared/ee/agency';
import { hasFeature } from '@shared/plans';
import { resolveEffectivePlan, storedPlan } from './plan';

afterEach(() => vi.unstubAllEnvs());

const USERS: [string | null | undefined, string | undefined, string][] = [
  ['free', 'user', 'free'],
  ['agency10', 'user', 'agency10'],
  ['pro', 'member', 'pro'],
  [null, 'user', 'free'],
  [undefined, undefined, 'free'],
  ['free', 'admin', 'internal'],
  ['pro5', 'admin', 'internal'],
  // Nobody in the cloud has this plan. A row that names it gives no paid feature.
  ['selfhost', 'user', 'free'],
];

describe.each([undefined, '', '0', 'true'])('in the cloud (SELF_HOSTED=%j)', (value) => {
  beforeEach(() => vi.stubEnv('SELF_HOSTED', value));

  it.each(USERS)('the plan of %j with the role %j is %s', (plan, role, expected) => {
    expect(resolveEffectivePlan(plan, role)).toBe(expected);
  });

  it('the stored plan is the plan column, and free when it is empty', () => {
    expect(storedPlan('agency25')).toBe('agency25');
    expect(storedPlan(null)).toBe('free');
    expect(storedPlan(undefined)).toBe('free');
    expect(storedPlan('selfhost')).toBe('free');
  });
});

describe('in a self-hosted copy', () => {
  beforeEach(() => vi.stubEnv('SELF_HOSTED', '1'));

  it.each(USERS)('the plan of %j with the role %j is selfhost', (plan, role) => {
    expect(resolveEffectivePlan(plan, role)).toBe('selfhost');
    expect(storedPlan(plan)).toBe('selfhost');
  });

  it('an admin gets no agency feature', () => {
    const plan = resolveEffectivePlan('agency10', 'admin');
    expect(isAgencyPlan(plan)).toBe(false);
    expect(hasFeature(plan, 'report.whiteLabel')).toBe(false);
  });
});
