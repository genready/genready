import { describe, it, expect, vi, beforeEach } from 'vitest';

const h = vi.hoisted(() => ({ send: vi.fn() }));
vi.mock('../auth', () => ({ sendTransactionalEmail: h.send }));

import { sendSetPasswordEmail } from '../services/emailNotifications';

const LINK = 'https://genready.ai/reset-password?token=abc&set=1';

beforeEach(() => {
  h.send.mockReset();
  h.send.mockResolvedValue(undefined);
});

describe('sendSetPasswordEmail', () => {
  it('sends the exact text of the spec', async () => {
    await sendSetPasswordEmail({ to: 'owner@example.com', host: 'example.com', link: LINK });
    const mail = h.send.mock.calls[0][0];
    expect(mail.to).toBe('owner@example.com');
    expect(mail.subject).toBe('Set your GenReady password');
    expect(mail.text).toBe(
      [
        'Hi,',
        '',
        'The GenReady plugin on the WordPress site example.com made a GenReady account for this email address. The site is connected to the account.',
        '',
        'Set your password to sign in on genready.ai:',
        LINK,
        '',
        'You can also sign in with Google, if this address is your Google account.',
        '',
        'This link works for 7 days. After that, use "Forgot password?" on the sign-in page.',
        '',
        'If this was not you, ignore this email. We delete the account after 30 days.',
        '',
        'GenReady',
      ].join('\n'),
    );
  });

  it('has the same words in the HTML part, a plain link, and the host as text', async () => {
    await sendSetPasswordEmail({ to: 'o@example.com', host: '<b>x</b>.example', link: LINK });
    const { html } = h.send.mock.calls[0][0];
    expect(html).toContain('&lt;b&gt;x&lt;/b&gt;.example');
    expect(html).toContain('<a href="https://genready.ai/reset-password?token=abc&amp;set=1">');
    expect(html).toContain(
      'This link works for 7 days. After that, use "Forgot password?" on the sign-in page.',
    );
    expect(html).toContain(
      'If this was not you, ignore this email. We delete the account after 30 days.',
    );
  });

  it('lets a send failure reach the caller', async () => {
    h.send.mockRejectedValueOnce(new Error('Resend API error (500)'));
    await expect(
      sendSetPasswordEmail({ to: 'o@example.com', host: 'example.com', link: LINK }),
    ).rejects.toThrow('Resend');
  });
});
