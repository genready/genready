import { describe, it, expect } from 'vitest';
import { lastSettledDay } from './days';

describe('lastSettledDay', () => {
  it.each([
    ['2026-12-23T01:59:59Z', '2026-12-21'],
    ['2026-12-23T02:00:00Z', '2026-12-22'],
    ['2026-12-23T23:59:59Z', '2026-12-22'],
    ['2027-01-01T00:00:00Z', '2026-12-30'],
  ])('at %s it is %s', (now, day) => {
    expect(lastSettledDay(new Date(now))).toBe(day);
  });
});
