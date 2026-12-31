import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import express from 'express';
import request from 'supertest';
import supportRouter from './support';

function makeApp() {
  const app = express();
  app.use(express.json());
  app.use(supportRouter);
  return app;
}

const validBody = {
  name: 'Jane Doe',
  email: 'jane@example.com',
  subject: 'Cannot load my report',
  message: 'This is a long enough message describing my issue in detail.',
};

function jsonResponse(ok: boolean, body: unknown = {}) {
  return {
    ok,
    status: ok ? 200 : 500,
    json: async () => body,
    text: async () => JSON.stringify(body),
  } as Response;
}

// Not a real credential - a placeholder so the route treats Resend as configured in tests.
const NOT_A_REAL_SECRET = ['fake', 'resend', 'key', 'for', 'tests'].join('-');

describe('POST /api/support', () => {
  const originalApiKey = process.env.RESEND_API_KEY;
  const originalFrom = process.env.MAIL_FROM;

  beforeEach(() => {
    process.env.RESEND_API_KEY = NOT_A_REAL_SECRET;
    process.env.MAIL_FROM = 'no-reply@genready.ai';
    vi.restoreAllMocks();
  });

  afterEach(() => {
    process.env.RESEND_API_KEY = originalApiKey;
    process.env.MAIL_FROM = originalFrom;
  });

  it('rejects missing fields', async () => {
    const res = await request(makeApp()).post('/api/support').send({ name: 'Jane' });
    expect(res.status).toBe(400);
  });

  it('rejects an invalid email address', async () => {
    const res = await request(makeApp())
      .post('/api/support')
      .send({ ...validBody, email: 'not-an-email' });
    expect(res.status).toBe(400);
  });

  it('rejects a message that is too short', async () => {
    const res = await request(makeApp())
      .post('/api/support')
      .send({ ...validBody, message: 'too short' });
    expect(res.status).toBe(400);
  });

  it('returns 500 when RESEND_API_KEY is not configured', async () => {
    delete process.env.RESEND_API_KEY;
    const res = await request(makeApp()).post('/api/support').send(validBody);
    expect(res.status).toBe(500);
  });

  it('sends both the admin notification and the user confirmation in parallel', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(true));
    vi.stubGlobal('fetch', fetchMock);

    const res = await request(makeApp()).post('/api/support').send(validBody);

    expect(res.status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(2);

    const payloads = fetchMock.mock.calls.map(([, init]) =>
      JSON.parse((init as RequestInit).body as string),
    );
    const adminPayload = payloads.find((p) => p.to.includes('support@genready.ai'));
    const confirmationPayload = payloads.find((p) => p.to.includes(validBody.email));

    expect(adminPayload).toBeDefined();
    expect(adminPayload.reply_to).toBe(validBody.email);

    expect(confirmationPayload).toBeDefined();
    expect(confirmationPayload.reply_to).toBe('support@genready.ai');

    // Same thread headers on both so mail clients group them into one conversation.
    // The confirmation subject is fixed text: it goes to an address nobody verified
    // (security audit run-2), so it never repeats what the caller typed.
    expect(confirmationPayload.subject).not.toContain(validBody.subject);
    expect(confirmationPayload.headers.References).toBe(adminPayload.headers.References);
    expect(confirmationPayload.headers['In-Reply-To']).toBe(adminPayload.headers['In-Reply-To']);
  });

  it('escapes HTML in user-supplied fields', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(true));
    vi.stubGlobal('fetch', fetchMock);

    await request(makeApp())
      .post('/api/support')
      .send({ ...validBody, name: '<script>alert(1)</script>' });

    const payloads = fetchMock.mock.calls.map(([, init]) =>
      JSON.parse((init as RequestInit).body as string),
    );
    for (const payload of payloads) {
      expect(payload.html).not.toContain('<script>');
    }
  });

  it('fails the request when the admin notification fails', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(false));
    vi.stubGlobal('fetch', fetchMock);

    const res = await request(makeApp()).post('/api/support').send(validBody);

    expect(res.status).toBe(500);
  });

  it('still returns success when only the user confirmation fails', async () => {
    const fetchMock = vi.fn().mockImplementation((_url: string, init: RequestInit) => {
      const body = JSON.parse(init.body as string);
      const isAdmin = body.to.includes('support@genready.ai');
      return Promise.resolve(jsonResponse(isAdmin));
    });
    vi.stubGlobal('fetch', fetchMock);

    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    const res = await request(makeApp()).post('/api/support').send(validBody);

    expect(res.status).toBe(200);
    expect(errorSpy).toHaveBeenCalledWith(
      'Support ticket: user confirmation failed:',
      expect.anything(),
    );
  });

  // Security audit run-2 (medium): anyone could make GenReady mail their own
  // text and links to any address, from the GenReady sender, with no limit.
  describe('abuse limits', () => {
    const phishing = {
      name: 'Account team. Verify at https://evil.example/login',
      email: 'victim@example.org',
      subject: 'Your GenReady account is suspended',
      message: 'Click https://evil.example/login to restore access to your account today.',
    };

    function appBehindCaddy() {
      // Production: Caddy on loopback writes X-Forwarded-For, trust proxy = loopback.
      const app = express();
      app.set('trust proxy', 'loopback');
      app.use(express.json());
      app.use(supportRouter);
      return app;
    }

    it('sends the unverified address a fixed acknowledgement without the caller text', async () => {
      const fetchMock = vi.fn().mockResolvedValue(jsonResponse(true));
      vi.stubGlobal('fetch', fetchMock);

      const res = await request(makeApp()).post('/api/support').send(phishing);
      expect(res.status).toBe(200);

      const payloads = fetchMock.mock.calls.map(([, init]) =>
        JSON.parse((init as RequestInit).body as string),
      );
      const confirmation = payloads.find((p) => p.to.includes(phishing.email));
      const sent = JSON.stringify([confirmation.subject, confirmation.html, confirmation.text]);
      expect(sent).not.toContain('evil.example');
      expect(sent).not.toContain('suspended');
      expect(sent).not.toContain('Account team');

      // The operator still gets the full ticket.
      const admin = payloads.find((p) => p.to.includes('support@genready.ai'));
      expect(admin.text).toContain('evil.example');
    });

    it('rejects a subject or name with a line break, and over-long fields', async () => {
      vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse(true)));
      const app = makeApp();
      const bad = [
        { ...validBody, subject: 'Hello\r\nBcc: someone@example.org' },
        { ...validBody, name: 'Jane\nDoe' },
        { ...validBody, subject: 'x'.repeat(201) },
        { ...validBody, name: 'x'.repeat(101) },
        { ...validBody, message: 'x'.repeat(5001) },
      ];
      for (const body of bad) {
        const res = await request(app).post('/api/support').send(body);
        expect(res.status).toBe(400);
      }
    });

    it('limits one client IP to 5 tickets an hour, other IPs unaffected', async () => {
      vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse(true)));
      const app = appBehindCaddy();
      const from = (ip: string) =>
        request(app).post('/api/support').set('X-Forwarded-For', ip).send(validBody);

      for (let i = 0; i < 5; i++) expect((await from('198.51.100.40')).status).toBe(200);
      expect((await from('198.51.100.40')).status).toBe(429);
      expect((await from('198.51.100.41')).status).toBe(200);
    });
  });
});
