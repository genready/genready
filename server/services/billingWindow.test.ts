import { describe, it, expect } from 'vitest';
import { getAnniversaryMonthBounds } from './billingWindow';

function utc(y: number, m: number, d: number): Date {
  return new Date(Date.UTC(y, m - 1, d));
}

describe('getAnniversaryMonthBounds', () => {
  describe('simple mid-month anniversary', () => {
    const regDate = utc(2024, 3, 15); // registered March 15, 2024

    it('returns window starting on this month when past anniversary day', () => {
      const { start, end } = getAnniversaryMonthBounds(regDate, utc(2025, 10, 20));
      expect(start.toISOString()).toBe('2025-10-15T00:00:00.000Z');
      expect(end.toISOString()).toBe('2025-11-15T00:00:00.000Z');
    });

    it('returns window starting last month when before anniversary day', () => {
      const { start, end } = getAnniversaryMonthBounds(regDate, utc(2025, 10, 10));
      expect(start.toISOString()).toBe('2025-09-15T00:00:00.000Z');
      expect(end.toISOString()).toBe('2025-10-15T00:00:00.000Z');
    });

    it('starts a new window exactly on the anniversary day', () => {
      const { start, end } = getAnniversaryMonthBounds(regDate, utc(2025, 10, 15));
      expect(start.toISOString()).toBe('2025-10-15T00:00:00.000Z');
      expect(end.toISOString()).toBe('2025-11-15T00:00:00.000Z');
    });
  });

  describe('day-of-month clamping for short months', () => {
    const regDate = utc(2024, 1, 31); // registered Jan 31, 2024

    it('clamps Feb end to Feb 28 in a non-leap year', () => {
      const { start, end } = getAnniversaryMonthBounds(regDate, utc(2025, 2, 15));
      // Window: Jan 31 -> Feb 28 (clamped)
      expect(start.toISOString()).toBe('2025-01-31T00:00:00.000Z');
      expect(end.toISOString()).toBe('2025-02-28T00:00:00.000Z');
    });

    it('clamps Feb end to Feb 29 in a leap year', () => {
      const { start, end } = getAnniversaryMonthBounds(regDate, utc(2024, 2, 15));
      // Window: Jan 31 -> Feb 29 (leap year clamp)
      expect(start.toISOString()).toBe('2024-01-31T00:00:00.000Z');
      expect(end.toISOString()).toBe('2024-02-29T00:00:00.000Z');
    });

    it('rolls into March correctly after Feb clamp', () => {
      const { start, end } = getAnniversaryMonthBounds(regDate, utc(2025, 3, 5));
      // now is March 5. Anniversary day 31 doesn't exist in March before the 5th,
      // so current window is Feb 28 -> Mar 31.
      expect(start.toISOString()).toBe('2025-02-28T00:00:00.000Z');
      expect(end.toISOString()).toBe('2025-03-31T00:00:00.000Z');
    });
  });

  describe('year boundary', () => {
    const regDate = utc(2023, 6, 10);

    it('crosses into new year correctly', () => {
      const { start, end } = getAnniversaryMonthBounds(regDate, utc(2024, 12, 20));
      expect(start.toISOString()).toBe('2024-12-10T00:00:00.000Z');
      expect(end.toISOString()).toBe('2025-01-10T00:00:00.000Z');
    });

    it('previous-year window when before anniversary in January', () => {
      const { start, end } = getAnniversaryMonthBounds(regDate, utc(2025, 1, 5));
      expect(start.toISOString()).toBe('2024-12-10T00:00:00.000Z');
      expect(end.toISOString()).toBe('2025-01-10T00:00:00.000Z');
    });
  });

  describe('invariants', () => {
    it('always produces a ~30-day window', () => {
      const regDate = utc(2024, 5, 20);
      for (let month = 1; month <= 12; month++) {
        const { start, end } = getAnniversaryMonthBounds(regDate, utc(2025, month, 25));
        const days = (end.getTime() - start.getTime()) / (1000 * 60 * 60 * 24);
        expect(days).toBeGreaterThanOrEqual(28);
        expect(days).toBeLessThanOrEqual(31);
      }
    });

    it('end is always after start', () => {
      const regDate = utc(2024, 7, 31);
      for (let month = 1; month <= 12; month++) {
        const { start, end } = getAnniversaryMonthBounds(regDate, utc(2025, month, 15));
        expect(end.getTime()).toBeGreaterThan(start.getTime());
      }
    });
  });
});
