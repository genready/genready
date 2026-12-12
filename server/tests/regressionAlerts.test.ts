import { describe, it, expect, vi, beforeEach } from 'vitest';

const { mockGetUser } = vi.hoisted(() => ({ mockGetUser: vi.fn() }));

vi.mock('../db', () => ({ db: {}, pool: {} }));
vi.mock('../storage', () => ({ storage: { getUser: mockGetUser } }));

import { regressionEmailRecipient } from '../services/regressionAlerts';

function user(over: Record<string, unknown> = {}) {
  return {
    id: 'user-1',
    email: 'owner@example.com',
    plan: 'pro',
    role: 'user',
    regressionEmails: true,
    ...over,
  };
}

describe('regressionEmailRecipient', () => {
  beforeEach(() => {
    mockGetUser.mockReset();
  });

  it('returns the address of a Pro user with regression alerts on', async () => {
    mockGetUser.mockResolvedValue(user());

    await expect(regressionEmailRecipient('user-1')).resolves.toEqual({
      to: 'owner@example.com',
    });
    expect(mockGetUser).toHaveBeenCalledWith('user-1');
  });

  it('returns null for a Free user', async () => {
    mockGetUser.mockResolvedValue(user({ plan: 'free' }));

    await expect(regressionEmailRecipient('user-1')).resolves.toBeNull();
  });

  it('returns null when the user turned regression alerts off', async () => {
    mockGetUser.mockResolvedValue(user({ regressionEmails: false }));

    await expect(regressionEmailRecipient('user-1')).resolves.toBeNull();
  });

  it('returns null for a user with no email', async () => {
    mockGetUser.mockResolvedValue(user({ email: '' }));

    await expect(regressionEmailRecipient('user-1')).resolves.toBeNull();
  });

  it('returns null for an unknown user', async () => {
    mockGetUser.mockResolvedValue(undefined);

    await expect(regressionEmailRecipient('user-1')).resolves.toBeNull();
  });
});
