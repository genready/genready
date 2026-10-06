import { describe, it, expect, vi, beforeEach } from 'vitest';

const { rows, runVerification, getUser, sendVerificationLostEmail } = vi.hoisted(() => ({
  rows: [] as any[],
  runVerification: vi.fn(),
  getUser: vi.fn(),
  sendVerificationLostEmail: vi.fn(),
}));

vi.mock('../db', () => ({
  db: { select: () => ({ from: () => ({ where: async () => rows }) }) },
}));
vi.mock('../services/domainService', () => ({ runVerification }));
vi.mock('../storage', () => ({ storage: { getUser } }));
vi.mock('../services/emailNotifications', () => ({ sendVerificationLostEmail }));

import { recheckVerifications } from '../jobs/verificationRecheck';

const domain = {
  id: 'd1',
  userId: 'u1',
  hostname: 'example.com',
  verificationMethod: 'meta',
  verificationStatus: 'verified',
};

// DOM-05: a domain that failed its weekly recheck became unverified without
// a word to its owner.
describe('recheckVerifications', () => {
  beforeEach(() => {
    rows.length = 0;
    vi.clearAllMocks();
    getUser.mockResolvedValue({ id: 'u1', email: 'owner@example.com' });
  });

  it('emails the owner what the check found when verification is lost', async () => {
    rows.push(domain);
    runVerification.mockResolvedValue({ status: 'failed', detail: 'The meta tag is missing.' });

    await recheckVerifications();

    expect(sendVerificationLostEmail).toHaveBeenCalledWith({
      to: 'owner@example.com',
      hostname: 'example.com',
      detail: 'The meta tag is missing.',
      domainId: 'd1',
    });
  });

  it('stays quiet when the domain still verifies', async () => {
    rows.push(domain);
    runVerification.mockResolvedValue({ status: 'verified', detail: 'Found the meta tag.' });
    await recheckVerifications();
    expect(sendVerificationLostEmail).not.toHaveBeenCalled();
  });

  it('keeps checking the other domains when one check throws', async () => {
    rows.push({ ...domain, id: 'd0' }, domain);
    runVerification
      .mockRejectedValueOnce(new Error('network'))
      .mockResolvedValueOnce({ status: 'failed', detail: 'No TXT records found.' });
    await recheckVerifications();
    expect(sendVerificationLostEmail).toHaveBeenCalledTimes(1);
  });
});
