import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => {
  const query = vi.fn();
  const release = vi.fn();
  return { query, release, connect: vi.fn(async () => ({ query, release })) };
});
vi.mock('../../db', () => ({ pool: { connect: h.connect } }));

import { inTransaction } from './transaction';

const texts = () => h.query.mock.calls.map(([text]) => text as string);
const fail = async () => {
  throw new Error('first');
};

beforeEach(() => {
  h.query.mockReset().mockResolvedValue({ rows: [] });
  h.release.mockReset();
});

describe('inTransaction', () => {
  it('commits, returns the result and releases the client', async () => {
    expect(await inTransaction(async () => 7)).toBe(7);
    expect(texts()).toEqual(['BEGIN', 'COMMIT']);
    expect(h.release).toHaveBeenCalledExactlyOnceWith(false);
  });

  it('rolls back, releases the client and throws the error', async () => {
    await expect(inTransaction(fail)).rejects.toThrow('first');
    expect(texts()).toEqual(['BEGIN', 'ROLLBACK']);
    expect(h.release).toHaveBeenCalledExactlyOnceWith(false);
  });

  it('drops a connection that cannot roll back and throws the first error', async () => {
    h.query.mockImplementation(async (text: string) => {
      if (text === 'ROLLBACK') throw new Error('connection is gone');
      return { rows: [] };
    });
    await expect(inTransaction(fail)).rejects.toThrow('first');
    expect(h.release).toHaveBeenCalledExactlyOnceWith(true);
  });
});
