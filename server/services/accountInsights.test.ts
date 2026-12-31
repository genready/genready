import { describe, expect, it, vi } from 'vitest';

vi.mock('../db', () => ({ db: {}, pool: {} }));
import { weekStart } from './accountInsights';

describe('weekStart', () => {
  it.each([
    ['2026-12-28T00:00:00.000Z', '2026-12-28'], // Monday
    ['2026-12-27T23:59:59.999Z', '2026-12-21'], // Sunday
    ['2027-01-01T12:00:00.000Z', '2026-12-28'], // The week goes over the year.
    ['2027-01-03T23:59:59.999Z', '2026-12-28'],
  ])('%s is in the week from %s', (time, monday) => {
    expect(new Date(weekStart(Date.parse(time))).toISOString()).toBe(`${monday}T00:00:00.000Z`);
  });
});
