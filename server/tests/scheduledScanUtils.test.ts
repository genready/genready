import { describe, it, expect } from 'vitest';
import { computeNextRunAt } from '../services/scheduledScanUtils';

describe('computeNextRunAt', () => {
  const base = new Date('2026-06-15T10:30:00.000Z');

  it('daily: advances by exactly 1 day', () => {
    const result = computeNextRunAt('daily', base);
    expect(result.toISOString()).toBe('2026-06-16T10:30:00.000Z');
  });

  it('weekly: advances by exactly 7 days', () => {
    const result = computeNextRunAt('weekly', base);
    expect(result.toISOString()).toBe('2026-06-22T10:30:00.000Z');
  });

  it('monthly: advances by one calendar month', () => {
    const result = computeNextRunAt('monthly', base);
    expect(result.toISOString()).toBe('2026-07-15T10:30:00.000Z');
  });

  it('monthly: handles end-of-month clamping (Jan 31 → Feb 28)', () => {
    const jan31 = new Date('2026-01-31T10:00:00.000Z');
    const result = computeNextRunAt('monthly', jan31);
    // JS Date.setUTCMonth clamps automatically: Feb 31 → Feb 28
    expect(result.getUTCMonth()).toBe(1); // February
    expect(result.getUTCDate()).toBeLessThanOrEqual(28);
  });

  it('throws on unknown cadence', () => {
    expect(() => computeNextRunAt('hourly' as any, base)).toThrow('Unknown cadence');
  });
});
