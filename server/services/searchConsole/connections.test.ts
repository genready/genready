import { describe, it, expect, vi, beforeEach } from 'vitest';

const h = vi.hoisted(() => ({
  rows: [] as unknown[],
  updateSet: vi.fn(),
  getAccessToken: vi.fn(),
  decryptSecret: vi.fn(),
}));

vi.mock('../../db', () => ({
  db: {
    select: () => ({ from: () => ({ where: () => ({ limit: async () => h.rows }) }) }),
    update: () => ({
      set: (v: unknown) => {
        h.updateSet(v);
        return { where: async () => undefined };
      },
    }),
  },
}));
vi.mock('../../lib/crypto', () => ({ decryptSecret: h.decryptSecret }));
vi.mock('./googleClient', async () => {
  const actual = await vi.importActual<typeof import('./googleClient')>('./googleClient');
  return { ...actual, getAccessToken: h.getAccessToken };
});

import { withAccessToken } from './connections';
import { GrantRevokedError } from './googleClient';

beforeEach(() => {
  h.rows = [{ id: 'c1', refreshTokenEnc: 'enc', status: 'active' }];
  h.updateSet.mockReset();
  h.getAccessToken.mockReset().mockResolvedValue('access');
  h.decryptSecret.mockReset().mockReturnValue('refresh');
});

describe('withAccessToken', () => {
  it('decrypts with the Search Console key and passes the access token to fn', async () => {
    const out = await withAccessToken('c1', async (t) => `used ${t}`);
    expect(out).toBe('used access');
    expect(h.decryptSecret).toHaveBeenCalledWith('enc', 'SEARCH_CONSOLE_TOKEN_KEY');
    expect(h.getAccessToken).toHaveBeenCalledWith('refresh');
  });

  it('marks the connection revoked and rethrows when Google revoked the grant', async () => {
    h.getAccessToken.mockRejectedValue(new GrantRevokedError());
    await expect(withAccessToken('c1', async () => 1)).rejects.toBeInstanceOf(GrantRevokedError);
    expect(h.updateSet).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'revoked', lastError: expect.any(String) }),
    );
  });

  it('does not mark revoked on other errors', async () => {
    h.getAccessToken.mockRejectedValue(new Error('network'));
    await expect(withAccessToken('c1', async () => 1)).rejects.toThrow('network');
    expect(h.updateSet).not.toHaveBeenCalled();
  });

  it('throws when the connection does not exist', async () => {
    h.rows = [];
    await expect(withAccessToken('nope', async () => 1)).rejects.toThrow(/not found/i);
  });
});
