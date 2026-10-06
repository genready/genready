import { describe, it, expect } from 'vitest';
import { nextDay } from '../services/billingWindow';

// The 402 CREDITS_EXHAUSTED message names the day the allowance resets.
describe('nextDay', () => {
  it('is the day after the period end', () => {
    expect(nextDay('2026-11-02')).toBe('2026-11-03');
  });

  it('rolls over months and years', () => {
    expect(nextDay('2026-10-31')).toBe('2026-11-01');
    expect(nextDay('2026-12-31')).toBe('2027-01-01');
  });

  it('handles a leap day', () => {
    expect(nextDay('2028-02-28')).toBe('2028-02-29');
  });
});
