import { describe, it, expect, vi, beforeEach } from 'vitest';

const { selectResult, updateSpy } = vi.hoisted(() => ({
  selectResult: { rows: [] as unknown[] },
  updateSpy: vi.fn(),
}));

function chain(getResult: () => unknown) {
  const obj: any = {
    from: () => obj,
    where: () => obj,
    limit: () => obj,
    set: () => obj,
    returning: () => obj,
    then: (resolve: (v: unknown) => unknown, reject?: (e: unknown) => unknown) =>
      Promise.resolve(getResult()).then(resolve, reject),
  };
  return obj;
}

vi.mock('../db', () => ({
  db: {
    select: () => chain(() => selectResult.rows),
    update: () => {
      updateSpy();
      return chain(() => [{ id: 'row-1', status: 'fixed_pending' }]);
    },
  },
  pool: {},
}));

import { setFindingStatus } from '../services/findings/store';

const FINDING_ID = 'crawl.robots.ai_blocked~a1b2c3d4e5f60718';
const base = { userId: 'user-1', findingId: FINDING_ID, status: 'fixed_pending' as const };

describe('setFindingStatus allow', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    selectResult.rows = [{ id: 'row-1', ownerKey: 'origin:https://other.com' }];
  });

  it('changes nothing when the veto refuses the matched finding', async () => {
    const result = await setFindingStatus({ ...base, allow: () => false });

    expect(result).toBeNull();
    expect(updateSpy).not.toHaveBeenCalled();
  });

  it('passes the matched row to the veto and updates when it agrees', async () => {
    const allow = vi.fn(() => true);

    const result = await setFindingStatus({ ...base, allow });

    expect(allow).toHaveBeenCalledWith(
      expect.objectContaining({ ownerKey: 'origin:https://other.com' }),
    );
    expect(result).toMatchObject({ status: 'fixed_pending' });
    expect(updateSpy).toHaveBeenCalledTimes(1);
  });

  it('updates as before without a veto', async () => {
    expect(await setFindingStatus(base)).not.toBeNull();
  });
});
