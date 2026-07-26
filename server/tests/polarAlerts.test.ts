import { describe, it, expect, vi, beforeEach } from 'vitest';

const { mockSendTransactionalEmail } = vi.hoisted(() => ({
  mockSendTransactionalEmail: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('../auth', () => ({
  sendTransactionalEmail: mockSendTransactionalEmail,
}));

import { alertPolarIssue, resetPolarAlertThrottle } from '../services/polarAlerts';

describe('polar operator alerts', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetPolarAlertThrottle();
    process.env.ALERT_EMAIL = 'ops@example.com';
  });

  it('emails the operator with actionable context', async () => {
    await alertPolarIssue('webhook_signature_invalid', 'Signature did not verify', 'bad mac');

    expect(mockSendTransactionalEmail).toHaveBeenCalledTimes(1);
    const payload = mockSendTransactionalEmail.mock.calls[0][0];
    expect(payload.to).toBe('ops@example.com');
    expect(payload.subject).toContain('Polar');
    // The whole point is that the operator can act without opening the code.
    expect(payload.text).toContain('Signature did not verify');
    expect(payload.text).toContain('POLAR_WEBHOOK_SECRET');
  });

  // A stale secret or a dead database fails on EVERY delivery Polar attempts.
  // Without throttling, one incident buries the inbox and the alerts get muted.
  it('sends only one email per kind inside the throttle window', async () => {
    await alertPolarIssue('webhook_handler_failed', 'first');
    await alertPolarIssue('webhook_handler_failed', 'second');
    await alertPolarIssue('webhook_handler_failed', 'third');

    expect(mockSendTransactionalEmail).toHaveBeenCalledTimes(1);
  });

  it('throttles each kind independently', async () => {
    await alertPolarIssue('webhook_handler_failed', 'handler');
    await alertPolarIssue('checkout_failed', 'checkout');

    expect(mockSendTransactionalEmail).toHaveBeenCalledTimes(2);
  });

  // Alerting runs inside the error handlers of the webhook and checkout paths.
  // If it threw, reporting a problem would itself become a second problem.
  it('never throws when the mail provider fails', async () => {
    mockSendTransactionalEmail.mockRejectedValueOnce(new Error('Resend down'));

    await expect(alertPolarIssue('portal_failed', 'portal broke')).resolves.toBeUndefined();
  });

  it('does not send when no recipient is configured', async () => {
    delete process.env.ALERT_EMAIL;
    const previousFrom = process.env.MAIL_FROM;
    delete process.env.MAIL_FROM;

    await expect(alertPolarIssue('checkout_failed', 'no recipient')).resolves.toBeUndefined();
    expect(mockSendTransactionalEmail).not.toHaveBeenCalled();

    if (previousFrom !== undefined) process.env.MAIL_FROM = previousFrom;
  });
});
