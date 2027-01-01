import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { periodFrom, periodText, withPeriod } from './analytics-period';

beforeEach(() => vi.useFakeTimers({ now: new Date('2027-01-09T12:00:00Z') }));
afterEach(() => vi.useRealTimers());

it('takes the period from the address, and 30 days without a valid one', () => {
  expect(periodFrom('?range=7d&x=1')).toBe('range=7d');
  expect(periodFrom('?to=2027-01-02&from=2027-01-01&range=custom')).toBe(
    'range=custom&from=2027-01-01&to=2027-01-02',
  );
  for (const search of ['', '?range=x', '?range=custom&from=2027-01-02&to=2027-01-01'])
    expect(periodFrom(search)).toBe('range=30d');
});

it('says which days these are', () => {
  expect(periodText('range=7d')).toBe('3 Jan 2027 to 9 Jan 2027 (UTC)');
  expect(periodText('range=today')).toBe('9 Jan 2027 (UTC)');
  expect(periodText('range=all')).toBe('Until 9 Jan 2027 (UTC)');
});

it('adds the period to an address with and without a query', () => {
  expect(withPeriod('/a', 'range=7d')).toBe('/a?range=7d');
  expect(withPeriod('/a?b=1', 'range=7d')).toBe('/a?b=1&range=7d');
});
