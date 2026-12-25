import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readTurnstileSiteKey } from './turnstile-site-key';

/** The key of the cloud. It is in the code. */
const BUILT_IN_KEY = '0x4AAAAAAB8wzCT2axbaBqkA';

beforeEach(() => {
  vi.stubEnv('VITE_TURNSTILE_SITE_KEY', undefined);
  vi.stubEnv('TURNSTILE_SECRET_KEY', undefined);
});
afterEach(() => vi.unstubAllEnvs());

describe('the Turnstile site key', () => {
  it.each([undefined, '0'])('is the built-in key in the cloud (SELF_HOSTED=%j)', (mode) => {
    vi.stubEnv('SELF_HOSTED', mode);
    expect(readTurnstileSiteKey()).toBe(BUILT_IN_KEY);
  });

  it('is null in a self-hosted copy without keys, never the key of the cloud', () => {
    vi.stubEnv('SELF_HOSTED', '1');
    expect(readTurnstileSiteKey()).toBeNull();
  });

  it('is the key of the copy when it has both keys', () => {
    vi.stubEnv('SELF_HOSTED', '1');
    vi.stubEnv('VITE_TURNSTILE_SITE_KEY', 'own-key');
    vi.stubEnv('TURNSTILE_SECRET_KEY', 'secret');
    expect(readTurnstileSiteKey()).toBe('own-key');
  });
});
