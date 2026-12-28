import { afterEach, describe, expect, it, vi } from 'vitest';
import { startGoogleSignIn } from './google-sign-in';

const SESSION = 'a1'.repeat(32);

function browser(protocol: string) {
  const window = { location: { href: '', protocol } };
  const document = { cookie: '' };
  vi.stubGlobal('window', window);
  vi.stubGlobal('document', document);
  vi.stubGlobal('localStorage', { getItem: () => SESSION, setItem: vi.fn() });
  return { window, document };
}

afterEach(() => vi.unstubAllGlobals());

describe('startGoogleSignIn', () => {
  it('goes to Google with the way back, and gives the session of the browser in a cookie', () => {
    const { window, document } = browser('https:');
    startGoogleSignIn({ returnTo: '/report/abc', marketing: true });
    expect(window.location.href).toBe('/auth/google?returnTo=%2Freport%2Fabc&marketing=1');
    // The id finds the scans of this browser, so it stays out of the address.
    expect(window.location.href).not.toContain(SESSION);
    expect(document.cookie).toBe(
      `g-session=${SESSION}; Path=/auth/google; Max-Age=600; SameSite=Lax; Secure`,
    );
  });

  it('works on a local copy without https', () => {
    const { document } = browser('http:');
    startGoogleSignIn({});
    expect(document.cookie).not.toContain('Secure');
  });
});
