import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { sendMock } = vi.hoisted(() => ({ sendMock: vi.fn() }));
vi.mock('../auth', () => ({ sendTransactionalEmail: sendMock }));

import { sendOpsAlert } from './opsAlert';

describe('sendOpsAlert', () => {
  beforeEach(() => {
    sendMock.mockReset();
    sendMock.mockResolvedValue(undefined);
    vi.stubEnv('ALERT_EMAIL', 'ops@example.com');
    vi.stubEnv('MAIL_FROM', 'noreply@example.com');
    vi.stubEnv('RESEND_API_KEY', 'key');
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it('sends to ALERT_EMAIL with the subject prefix and escaped html', async () => {
    expect(await sendOpsAlert('Spend at 85%', 'Line <b>1</b> & "two"\nLine 3')).toBe(true);
    expect(sendMock).toHaveBeenCalledTimes(1);
    const payload = sendMock.mock.calls[0][0];
    expect(payload.to).toBe('ops@example.com');
    expect(payload.subject).toBe('[GenReady] Spend at 85%');
    expect(payload.text).toBe('Line <b>1</b> & "two"\nLine 3');
    expect(payload.html).toContain('Line &lt;b&gt;1&lt;&#x2F;b&gt; &amp; &quot;two&quot;');
    expect(payload.html).not.toContain('<b>1</b>');
  });

  it('falls back to MAIL_FROM, and sends nothing without a recipient', async () => {
    vi.stubEnv('ALERT_EMAIL', '');
    await sendOpsAlert('s', 't');
    expect(sendMock.mock.calls[0][0].to).toBe('noreply@example.com');

    sendMock.mockClear();
    vi.stubEnv('MAIL_FROM', '');
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    await expect(sendOpsAlert('s', 't')).resolves.toBe(false);
    expect(sendMock).not.toHaveBeenCalled();
  });

  // The mailer only warns then, so this must not count as sent.
  it.each(['RESEND_API_KEY', 'MAIL_FROM'])('is not sent without %s', async (name) => {
    vi.stubEnv(name, '');
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(await sendOpsAlert('s', 't')).toBe(false);
  });

  it('never throws when the mailer fails', async () => {
    sendMock.mockRejectedValue(new Error('resend down: secret-token'));
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    await expect(sendOpsAlert('s', 't')).resolves.toBe(false);
    expect(err).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(err.mock.calls)).not.toContain('secret-token');
  });
});
