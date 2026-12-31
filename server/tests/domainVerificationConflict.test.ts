import { describe, it, expect, vi, beforeEach } from 'vitest';

const { where, holder } = vi.hoisted(() => ({
  where: vi.fn(),
  holder: { userId: 'someone-else' },
}));
vi.mock('../db', () => ({
  db: {
    update: () => ({ set: () => ({ where }) }),
    select: () => ({ from: () => ({ where: () => ({ limit: async () => [holder] }) }) }),
  },
}));
vi.mock('../services/authoritativeTxt', () => ({
  resolveTxtAuthoritative: async () => [['genready-verification=tok']],
}));

import { runVerification } from '../services/domainService';

const domain = {
  id: 'd1',
  userId: 'me',
  hostname: 'example.com',
  verificationToken: 'tok',
} as any;

/** What Drizzle throws when Postgres rejects the write on a unique index. */
function uniqueViolation() {
  return Object.assign(new Error('Failed query: update "domains" ...'), {
    cause: Object.assign(new Error('duplicate key value'), { code: '23505' }),
  });
}

// When another account had already verified the hostname, the save hit the
// unique index, the async route never answered, and the browser got a 408
// after 30 seconds with no explanation.
describe('runVerification when another account owns the hostname', () => {
  beforeEach(() => where.mockReset());

  it('fails with a reason instead of throwing', async () => {
    where.mockRejectedValueOnce(uniqueViolation()).mockResolvedValueOnce(undefined);

    const result = await runVerification(domain, 'dns');

    expect(result.status).toBe('failed');
    expect(result.detail).toBe(
      'Another GenReady account has already verified example.com. If this site is yours, contact support@genready.ai.',
    );
    expect(where).toHaveBeenCalledTimes(2);
  });

  it('says so when the verified copy is in the same account', async () => {
    holder.userId = 'me';
    where.mockRejectedValueOnce(uniqueViolation()).mockResolvedValueOnce(undefined);
    const result = await runVerification(domain, 'dns');
    expect(result.detail).toBe(
      'example.com is already verified in your account. Open it from your Sites list.',
    );
    holder.userId = 'someone-else';
  });

  it('still throws on any other database error', async () => {
    where.mockRejectedValueOnce(new Error('connection reset'));
    await expect(runVerification(domain, 'dns')).rejects.toThrow('connection reset');
  });

  it('verifies when the save succeeds', async () => {
    where.mockResolvedValueOnce(undefined);
    await expect(runVerification(domain, 'dns')).resolves.toMatchObject({ status: 'verified' });
  });
});
