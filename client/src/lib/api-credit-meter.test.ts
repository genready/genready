import { describe, it, expect } from 'vitest';
import { apiCreditMeter } from './api-credit-meter';

describe('apiCreditMeter', () => {
  it('reads the API credits, not the daily scan fields', () => {
    const meter = apiCreditMeter({
      // The daily web-scan guardrail, which the page used to show.
      ...({ used: 5, limit: null, isUnlimited: true } as object),
      apiCredits: { used: 5, limit: 3000, isUnlimited: false },
    });
    expect(meter).toEqual({ used: 5, limit: 3000, isUnlimited: false, percent: 0 });
  });

  it('works out the percentage for the warnings', () => {
    expect(
      apiCreditMeter({ apiCredits: { used: 20, limit: 25, isUnlimited: false } })?.percent,
    ).toBe(80);
    expect(
      apiCreditMeter({ apiCredits: { used: 25, limit: 25, isUnlimited: false } })?.percent,
    ).toBe(100);
  });

  it('reports 0% when unlimited, and nothing before usage loads', () => {
    expect(
      apiCreditMeter({ apiCredits: { used: 9, limit: null, isUnlimited: true } })?.percent,
    ).toBe(0);
    expect(apiCreditMeter(undefined)).toBeNull();
  });
});
