import { describe, it, expect, afterEach, vi } from 'vitest';
import { getAppBaseUrl } from '../utils/appBaseUrl';

afterEach(() => vi.unstubAllEnvs());

describe('getAppBaseUrl', () => {
  it('uses APP_BASE_URL without a trailing slash', () => {
    vi.stubEnv('APP_BASE_URL', 'https://genready.ai/');
    expect(getAppBaseUrl()).toBe('https://genready.ai');
  });

  it('falls back to the request host, then to localhost', () => {
    vi.stubEnv('APP_BASE_URL', '');
    const req = { get: () => '127.0.0.1:5002', protocol: 'http' } as any;
    expect(getAppBaseUrl(req)).toBe('http://127.0.0.1:5002');
    expect(getAppBaseUrl()).toBe('http://localhost:5000');
  });
});
