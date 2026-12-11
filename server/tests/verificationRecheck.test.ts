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

  it('keeps a Search Console domain verified and sends no email on a transient Google failure', async () => {
    rows.push({ ...domain, verificationMethod: 'search_console' });
    runVerification.mockResolvedValue({
      status: 'failed',
      detail: 'Google could not be reached.',
      transient: true,
    });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

    await recheckVerifications();

    expect(sendVerificationLostEmail).not.toHaveBeenCalled();
    expect(getUser).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('example.com'));
    warn.mockRestore();
  });

  it('sends no email to an unclaimed account that the WordPress plugin made', async () => {
    rows.push(domain);
    getUser.mockResolvedValue({
      id: 'u1',
      email: 'owner@example.com',
      createdVia: 'wordpress',
      claimedAt: null,
    });
    runVerification.mockResolvedValue({ status: 'failed', detail: 'The meta tag is missing.' });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

    await recheckVerifications();

    expect(sendVerificationLostEmail).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledWith(
      '[verification-recheck] example.com failed recheck: The meta tag is missing.',
    );
    expect(warn).toHaveBeenCalledWith(
      '[verification-recheck] example.com lost verification; owner account unclaimed, no email',
    );
    warn.mockRestore();
  });

  it('emails a WordPress account that its owner claimed, and a normal account', async () => {
    rows.push(domain, { ...domain, id: 'd2', userId: 'u2', hostname: 'other.example' });
    getUser.mockImplementation(async (id: string) =>
      id === 'u1'
        ? {
            id,
            email: 'owner@example.com',
            createdVia: 'wordpress',
            claimedAt: new Date('2026-10-20T00:00:00Z'),
          }
        : { id, email: 'two@example.com', createdVia: null, claimedAt: null },
    );
    runVerification.mockResolvedValue({ status: 'failed', detail: 'No TXT records found.' });

    await recheckVerifications();

    expect(sendVerificationLostEmail).toHaveBeenCalledTimes(2);
    expect(sendVerificationLostEmail.mock.calls.map((c) => c[0].to)).toEqual([
      'owner@example.com',
      'two@example.com',
    ]);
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
