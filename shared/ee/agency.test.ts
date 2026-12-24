import { describe, it, expect } from 'vitest';
import { isAgencyPlan, AGENCY_CODES } from './agency';

describe('isAgencyPlan', () => {
  it.each(['agency', 'agency10', 'agency25', 'agency50', 'internal'])('is true for %s', (plan) => {
    expect(isAgencyPlan(plan)).toBe(true);
  });

  it.each(['free', 'pro', 'pro1', 'pro5', 'selfhost', null, undefined, 'nope'])(
    'is false for %s',
    (plan) => {
      expect(isAgencyPlan(plan)).toBe(false);
    },
  );
});

describe('AGENCY_CODES', () => {
  it('maps each key to the string of the same name', () => {
    for (const [key, value] of Object.entries(AGENCY_CODES)) expect(value).toBe(key);
  });
});
