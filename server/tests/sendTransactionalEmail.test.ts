import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('../storage', () => ({ storage: {} }));
vi.mock('../db', () => ({ db: {}, pool: {} }));

import { sendTransactionalEmail } from '../auth';

const fetchSpy = vi.fn();

beforeEach(() => {
  vi.stubEnv('RESEND_API_KEY', 'test-only-not-a-real-key');
  vi.stubEnv('MAIL_FROM', 'GenReady <noreply@example.com>');
  fetchSpy.mockReset();
  fetchSpy.mockResolvedValue({ ok: true });
  vi.stubGlobal('fetch', fetchSpy);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('sendTransactionalEmail headers', () => {
  it('sends the headers in the Resend request body', async () => {
    await sendTransactionalEmail({
      to: 'a@example.com',
      subject: 's',
      html: '<p>h</p>',
      text: 't',
      headers: { 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' },
    });
    const body = JSON.parse(fetchSpy.mock.calls[0][1].body);
    expect(body.headers).toEqual({ 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' });
  });

  it('leaves headers out when none are given', async () => {
    await sendTransactionalEmail({ to: 'a@example.com', subject: 's', html: 'h', text: 't' });
    const body = JSON.parse(fetchSpy.mock.calls[0][1].body);
    expect(body).not.toHaveProperty('headers');
  });
});
