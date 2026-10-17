import { describe, it, expect, vi, beforeEach } from 'vitest';

const TOKEN = 'a'.repeat(48);
const TAG = `<meta name="genready-site-verification" content="${TOKEN}">`;

const h = vi.hoisted(() => ({
  updates: [] as Array<Record<string, unknown>>,
  rows: [] as unknown[],
  pages: new Map<string, string | Error>(),
  sendLost: vi.fn(),
}));

vi.mock('../db', () => ({
  db: {
    update: () => ({
      set: (v: Record<string, unknown>) => ({ where: async () => h.updates.push(v) }),
    }),
    select: () => ({ from: () => ({ where: async () => h.rows }) }),
  },
}));
vi.mock('../utils/fetchWithTimeout', () => ({
  fetchWithTimeout: vi.fn(async (url: string) => {
    const page = h.pages.get(new URL(url).origin);
    if (page instanceof Error || page === undefined)
      throw page ?? new Error('getaddrinfo ENOTFOUND');
    return new Response(page, { status: 200 });
  }),
}));
vi.mock('../services/authoritativeTxt', () => ({ resolveTxtAuthoritative: vi.fn() }));
vi.mock('../storage', () => ({
  storage: { getUser: vi.fn(async () => ({ id: 'u1', email: 'owner@example.com' })) },
}));
vi.mock('../services/emailNotifications', () => ({ sendVerificationLostEmail: h.sendLost }));

import { runVerification } from '../services/domainService';
import { recheckVerifications } from '../jobs/verificationRecheck';
import { fetchWithTimeout } from '../utils/fetchWithTimeout';

const domain = (over: Record<string, unknown> = {}) =>
  ({
    id: 'd1',
    userId: 'u1',
    hostname: 'example.com',
    verificationToken: TOKEN,
    verificationStatus: 'verified',
    verificationMethod: 'wordpress',
    ...over,
  }) as any;

beforeEach(() => {
  h.updates.length = 0;
  h.rows.length = 0;
  h.pages.clear();
  vi.clearAllMocks();
});

describe("runVerification(domain, 'wordpress')", () => {
  it('reads the meta tag on the homepage and keeps the method wordpress', async () => {
    h.pages.set('https://example.com', `<html><head>${TAG}</head></html>`);
    const result = await runVerification(domain(), 'wordpress');
    expect(result.status).toBe('verified');
    const url = vi.mocked(fetchWithTimeout).mock.calls[0][0] as string;
    expect(url.startsWith('https://example.com/?genready-verify=')).toBe(true);
    expect(url).not.toContain('.well-known');
    expect(h.updates[0]).toMatchObject({
      verificationStatus: 'verified',
      verificationMethod: 'wordpress',
    });
  });

  it('reads the www homepage when the bare host does not load', async () => {
    h.pages.set('https://www.example.com', `<html><head>${TAG}</head></html>`);
    const result = await runVerification(domain(), 'wordpress');
    expect(result.status).toBe('verified');
    expect(h.updates[0]).toMatchObject({ verificationMethod: 'wordpress' });
  });

  it('does not try www when the bare host loads without the tag', async () => {
    h.pages.set('https://example.com', '<html></html>');
    h.pages.set('https://www.example.com', `<html><head>${TAG}</head></html>`);
    const result = await runVerification(domain(), 'wordpress');
    expect(result.status).toBe('failed');
    expect(fetchWithTimeout).toHaveBeenCalledTimes(1);
  });
});

describe('recheckVerifications for plugin sites', () => {
  it('keeps a plugin site with the tag verified', async () => {
    h.rows.push(domain());
    h.pages.set('https://example.com', `<html><head>${TAG}</head></html>`);
    await recheckVerifications();
    expect(h.sendLost).not.toHaveBeenCalled();
    expect(h.updates[0]).toMatchObject({
      verificationStatus: 'verified',
      verificationMethod: 'wordpress',
    });
  });

  it('fails a plugin site without the tag and emails the owner', async () => {
    h.rows.push(domain());
    h.pages.set('https://example.com', '<html></html>');
    await recheckVerifications();
    expect(h.updates[0]).toMatchObject({ verificationStatus: 'failed' });
    expect(h.sendLost).toHaveBeenCalledWith(
      expect.objectContaining({ to: 'owner@example.com', hostname: 'example.com' }),
    );
  });
});
