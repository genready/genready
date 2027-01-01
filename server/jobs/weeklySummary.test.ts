import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../db', () => ({ db: {}, pool: {} }));
vi.mock('../auth', () => ({ sendTransactionalEmail: vi.fn() }));
import type { WeekNumbers } from '../services/weekNumbers';
import { runWeeklySummary, summaryText, type WeeklySummaryDeps } from './weeklySummary';

const NOW: WeekNumbers = {
  visitors: 412,
  scanVisitors: 88,
  newAccounts: 12,
  activated: 5,
  active: { web: 7, agent: 3, wordpress: 6, api: 1 },
  newTrials: 2,
  newCustomers: 1,
  cancelScheduled: 0,
  trialsEndedUnpaid: 3,
  customersEnded: 1,
  deleted: 0,
  newErrorTypes: 4,
};
const BEFORE: WeekNumbers = {
  ...NOW,
  visitors: 300,
  newAccounts: 4,
  activated: 1,
  active: { web: 2, agent: 0, wordpress: 0, api: 0 },
};

describe('summaryText', () => {
  const text = summaryText('2027-01-11', NOW, BEFORE);

  it('has one line for each number, next to the week before', () => {
    expect(text.split('\n')).toEqual([
      'The week from 2027-01-11 (Monday to Sunday, UTC), without our own accounts.',
      '',
      'Visitors: 412 (week before: 300)',
      'Visitors who scanned: 88 (week before: 88)',
      'New accounts: 12 (week before: 4)',
      'Activated: 5 of 12 (week before: 1 of 4)',
      'Active on the website: 7 (week before: 2)',
      'Active with an AI agent: 3 (week before: 0)',
      'Active with the WordPress plugin: 6 (week before: 0)',
      'Active with the API: 1 (week before: 0)',
      'New trials: 2 (week before: 2)',
      'New customers: 1 (week before: 1)',
      'Cancellations scheduled: 0 (week before: 0)',
      'Trials ended without payment: 3 (week before: 3)',
      'Customers lost: 1 (week before: 1)',
      'Accounts deleted: 0 (week before: 0)',
      'New error types: 4 (week before: 4)',
      '',
      'An account has 7 days to become activated, so the first of the two numbers can still grow.',
      expect.stringMatching(/^https?:\/\/[^/]+\/admin$/),
    ]);
  });

  it('has a percentage only from 20 new accounts on', () => {
    expect(text).not.toContain('%');
    expect(summaryText('2027-01-11', { ...NOW, newAccounts: 20 }, BEFORE)).toContain(
      'Activated: 5 of 20 (25%) (week before: 1 of 4)',
    );
  });

  it('has no number for visitors that nobody counted yet', () => {
    expect(summaryText('2027-01-04', NOW, { ...BEFORE, visitors: null })).toContain(
      'Visitors: 412 (week before: not known)',
    );
  });

  it('has no email address', () => expect(text).not.toContain('@'));
});

describe('runWeeklySummary', () => {
  let sent: Set<string>;
  let deps: { [K in keyof WeeklySummaryDeps]: ReturnType<typeof vi.fn<WeeklySummaryDeps[K]>> };
  const run = (time: string) => runWeeklySummary(new Date(time), deps);

  beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    sent = new Set();
    deps = {
      numbers: vi.fn(async () => NOW),
      send: vi.fn(async () => {}),
      wasSent: vi.fn(async (week) => sent.has(week)),
      markSent: vi.fn(async (week) => void sent.add(week)),
    };
  });

  it('sends one email from Monday 07:00 UTC on', async () => {
    expect(await run('2027-01-18T06:59:59Z')).toBe('not_due');
    expect(deps.send).not.toHaveBeenCalled();
    expect(await run('2027-01-18T07:00:00Z')).toBe('sent');
    expect(deps.send).toHaveBeenCalledWith(
      'Week of 2027-01-11',
      expect.stringContaining('New accounts: 12'),
    );
    expect(deps.numbers.mock.calls.map(([start]) => start.toISOString())).toEqual([
      '2027-01-11T00:00:00.000Z',
      '2027-01-04T00:00:00.000Z',
    ]);
    expect(await run('2027-01-18T08:00:00Z')).toBe('already_sent');
    expect(await run('2027-01-24T23:59:59Z')).toBe('already_sent');
    expect(deps.send).toHaveBeenCalledTimes(1);
  });

  it('sends later in the week when the server was down on Monday', async () => {
    expect(await run('2027-01-20T12:00:00Z')).toBe('sent');
    expect(sent).toEqual(new Set(['2027-01-11']));
  });

  it('tries again when the email was not sent', async () => {
    deps.send.mockRejectedValueOnce(new Error('down'));
    expect(await run('2027-01-18T07:00:00Z')).toBe('failed');
    expect(deps.markSent).not.toHaveBeenCalled();
    expect(await run('2027-01-18T08:00:00Z')).toBe('sent');
  });

  it('sends nothing without the numbers', async () => {
    deps.numbers.mockRejectedValue(new Error('params: ann@example.com'));
    expect(await run('2027-01-18T07:00:00Z')).toBe('failed');
    expect(deps.send).not.toHaveBeenCalled();
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain('ann@');
  });
});
