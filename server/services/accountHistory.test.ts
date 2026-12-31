import { beforeEach, describe, expect, it, vi } from 'vitest';

const { calls, down } = vi.hoisted(() => ({
  calls: [] as string[],
  // What Drizzle throws: the parameters are in the message.
  down: () => Object.assign(new Error('Failed query: select 1\nparams: user-1'), { code: '08006' }),
}));

vi.mock('../db', () => {
  const fail = (name: string) => () => {
    calls.push(name);
    throw down();
  };
  return { db: { select: fail('select'), insert: fail('insert') }, pool: {} };
});
vi.mock('./internalAccounts', () => ({ internalUserIds: async () => [] }));

import {
  cancelReason,
  readDeletionFacts,
  recordAccountDeleted,
  recordAccountHistory,
} from './accountHistory';

const FACTS = {
  plan: 'pro1',
  paid: true,
  accountAgeDays: 40,
  daysOnPlan: 30,
  finishedScans: 3,
  internal: false,
};

describe('cancelReason', () => {
  it.each([
    ['too_expensive', 'too_expensive'],
    ['new_value_of_polar', 'other'],
    [null, undefined],
    [undefined, undefined],
    [7, undefined],
  ])('%s gives %s', (value, reason) => {
    expect(cancelReason(value)).toBe(reason);
  });
});

describe('when the database is away', () => {
  let errors: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    calls.length = 0;
    errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    errors.mockClear();
  });
  const expectOneSafeLine = () => {
    expect(errors).toHaveBeenCalledTimes(1);
    const line = JSON.stringify(errors.mock.calls);
    expect(line).toContain('08006');
    expect(line).not.toContain('user-1');
  };

  it('recordAccountHistory resolves, writes no row and logs one line without the user ID', async () => {
    await expect(
      recordAccountHistory({ userId: 'user-1', kind: 'signup' }),
    ).resolves.toBeUndefined();
    expect(calls).toEqual(['select']);
    expectOneSafeLine();
  });

  it('readDeletionFacts gives null', async () => {
    expect(await readDeletionFacts('user-1')).toBeNull();
    expectOneSafeLine();
  });

  it('recordAccountDeleted resolves', async () => {
    await expect(recordAccountDeleted(FACTS, 'self')).resolves.toBeUndefined();
    expect(calls).toEqual(['insert']);
    expectOneSafeLine();
  });

  it('recordAccountDeleted without facts makes no query', async () => {
    await recordAccountDeleted(null, 'self');
    expect(calls).toEqual([]);
    expect(errors).not.toHaveBeenCalled();
  });
});
