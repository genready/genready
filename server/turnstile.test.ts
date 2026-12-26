import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { isTurnstileOn, verifyTurnstileToken } from './turnstile';

const fetchMock = vi.fn();

function keys(mode: string, site: string | undefined, secret: string | undefined) {
  vi.stubEnv('SELF_HOSTED', mode);
  vi.stubEnv('VITE_TURNSTILE_SITE_KEY', site);
  vi.stubEnv('TURNSTILE_SECRET_KEY', secret);
}

beforeEach(() => {
  vi.stubEnv('NODE_ENV', 'production');
  vi.stubGlobal('fetch', fetchMock);
  fetchMock.mockResolvedValue({ json: async () => ({ success: true }) });
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  fetchMock.mockReset();
});

describe('Turnstile in the cloud', () => {
  it.each([
    [undefined, undefined],
    ['site', undefined],
    ['', ''],
  ])('refuses without the secret (site key %j, secret %j)', async (site, secret) => {
    keys('0', site, secret);
    expect(isTurnstileOn()).toBe(true);
    expect(await verifyTurnstileToken('a-real-looking-token')).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('asks Cloudflare with the secret, also without a site key on the server', async () => {
    keys('0', undefined, 'secret');
    expect(isTurnstileOn()).toBe(true);
    expect(await verifyTurnstileToken('a-real-looking-token')).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(await verifyTurnstileToken('')).toBe(false);
  });
});

describe('Turnstile in a self-hosted copy', () => {
  it.each([
    [undefined, undefined],
    ['site', undefined],
    [undefined, 'secret'],
    ['site', ' '],
  ])('is off without both keys (site key %j, secret %j)', async (site, secret) => {
    keys('1', site, secret);
    expect(isTurnstileOn()).toBe(false);
    expect(await verifyTurnstileToken('')).toBe(true);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('works as in the cloud with both keys', async () => {
    keys('1', 'site', 'secret');
    expect(isTurnstileOn()).toBe(true);
    expect(await verifyTurnstileToken('')).toBe(false);
    expect(await verifyTurnstileToken('a-real-looking-token')).toBe(true);
    fetchMock.mockResolvedValue({ json: async () => ({ success: false }) });
    expect(await verifyTurnstileToken('a-real-looking-token')).toBe(false);
  });
});
