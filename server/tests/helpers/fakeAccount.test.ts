import { describe, it, expect, vi } from 'vitest';

vi.mock('../../db', () => ({ db: {}, pool: {} }));
vi.mock('../../storage', () => ({ storage: {} }));

import { withOwnerAccount } from './fakeAccount';

describe('withOwnerAccount', () => {
  it('signs the request in as the owner of their own account', () => {
    const req: Record<string, unknown> = {};
    withOwnerAccount(req, { id: 'u1', plan: 'pro3' });
    expect(req.user).toEqual({ id: 'u1', plan: 'pro3' });
    expect(req.account).toMatchObject({
      actorId: 'u1',
      ownerId: 'u1',
      role: 'owner',
      plan: 'pro3',
      off: false,
    });
  });
});
