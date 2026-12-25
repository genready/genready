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

  // Whoever sends the request picks the host, and a link to reset a password goes there.
  it('never uses the request host in production', () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('APP_BASE_URL', ' ');
    const req = { get: () => 'evil.example', protocol: 'https' } as any;
    expect(getAppBaseUrl(req)).toBe('https://genready.ai');
    vi.stubEnv('SELF_HOSTED', '1');
    expect(getAppBaseUrl(req)).toBe('http://localhost:3030');
    vi.stubEnv('APP_BASE_URL', 'https://genready.example.com');
    expect(getAppBaseUrl(req)).toBe('https://genready.example.com');
  });
});
