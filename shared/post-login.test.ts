import { afterEach, describe, it, expect, vi } from 'vitest';
import { googleAuthPath, isSafeReturnPath, needsFullPageLoad, postLoginPath } from './post-login';

describe('isSafeReturnPath', () => {
  it('accepts same-origin paths', () => {
    expect(isSafeReturnPath('/report/abc')).toBe(true);
    expect(isSafeReturnPath('/pricing?plan=pro')).toBe(true);
    expect(isSafeReturnPath('/clients#client-1')).toBe(true);
  });

  // "/\evil.com" looks relative, but browsers normalize the backslash and read
  // it as the protocol-relative "//evil.com".
  it('rejects paths that leave the origin', () => {
    expect(isSafeReturnPath('//evil.com')).toBe(false);
    expect(isSafeReturnPath('/\\evil.com')).toBe(false);
    expect(isSafeReturnPath('https://evil.com/x')).toBe(false);
    expect(isSafeReturnPath('http://internal.invalid/x')).toBe(false);
    for (const place of [
      '//evil.com#client-1',
      '/\\evil.com#/clients',
      '/\t/evil.com#x',
      '#//evil.com',
    ]) {
      expect(isSafeReturnPath(place), place).toBe(false);
    }
  });

  it('rejects empty and non-string values', () => {
    expect(isSafeReturnPath('')).toBe(false);
    expect(isSafeReturnPath(undefined)).toBe(false);
    expect(isSafeReturnPath(null)).toBe(false);
  });
});

describe('postLoginPath', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('sends the admin of a self-hosted copy to the dashboard, with its scan form', () => {
    vi.stubEnv('SELF_HOSTED', '1');
    expect(postLoginPath({ role: 'admin' })).toBe('/dashboard');
    vi.stubEnv('SELF_HOSTED', '0');
    expect(postLoginPath({ role: 'admin' })).toBe('/admin');
  });

  // The homepage no longer forwards signed-in users, so a plain login must
  // land on the dashboard itself.
  it('sends a user with no returnTo to the dashboard', () => {
    expect(postLoginPath({ role: 'user' })).toBe('/dashboard');
  });

  it('sends an admin with no returnTo to the admin page', () => {
    expect(postLoginPath({ role: 'admin' })).toBe('/admin');
  });

  it('sends every role back to a safe returnTo', () => {
    expect(postLoginPath({ returnTo: '/report/abc', role: 'user' })).toBe('/report/abc');
    expect(postLoginPath({ returnTo: '/report/abc', role: 'admin' })).toBe('/report/abc');
  });

  it('ignores an unsafe returnTo', () => {
    expect(postLoginPath({ returnTo: '//evil.com', role: 'user' })).toBe('/dashboard');
  });

  it('carries the plan to the returnTo page', () => {
    expect(postLoginPath({ returnTo: '/pricing', plan: 'pro', role: 'user' })).toBe(
      '/pricing?plan=pro',
    );
    expect(postLoginPath({ returnTo: '/pricing?ref=x', plan: 'pro', role: 'user' })).toBe(
      '/pricing?ref=x&plan=pro',
    );
  });

  it('keeps the place on the page, and puts the plan before it', () => {
    const back = '/clients#client-1';
    expect(postLoginPath({ returnTo: back, role: 'user' })).toBe(back);
    expect(postLoginPath({ returnTo: '/pricing#faq', plan: 'pro' })).toBe('/pricing?plan=pro#faq');
    expect(postLoginPath({ returnTo: '/pricing?ref=x#a?b', plan: 'pro' })).toBe(
      '/pricing?ref=x&plan=pro#a?b',
    );
    expect(postLoginPath({ returnTo: '//evil.com#client-1', role: 'user' })).toBe('/dashboard');
  });

  it('drops the plan when there is no returnTo', () => {
    expect(postLoginPath({ plan: 'pro', role: 'user' })).toBe('/dashboard');
  });
});

describe('googleAuthPath', () => {
  it('sends the plan and return path through Google sign-in', () => {
    expect(googleAuthPath({ returnTo: '/pricing', plan: 'pro' })).toBe(
      '/auth/google?returnTo=%2Fpricing%3Fplan%3Dpro',
    );
  });

  it('keeps a plain return path', () => {
    expect(googleAuthPath({ returnTo: '/report/abc' })).toBe(
      '/auth/google?returnTo=%2Freport%2Fabc',
    );
  });

  it('keeps the place on the page', () => {
    expect(googleAuthPath({ returnTo: '/clients#client-1' })).toBe(
      '/auth/google?returnTo=%2Fclients%23client-1',
    );
    expect(googleAuthPath({ returnTo: '//evil.com#client-1' })).toBe('/auth/google');
  });

  it('sends nothing for a missing or unsafe return path', () => {
    expect(googleAuthPath({})).toBe('/auth/google');
    expect(googleAuthPath({ returnTo: '//evil.com', plan: 'pro' })).toBe('/auth/google');
  });
});

describe('googleAuthPath marketing consent', () => {
  it('adds marketing=1 when the box is checked', () => {
    expect(googleAuthPath({ marketing: true })).toBe('/auth/google?marketing=1');
  });

  it('adds marketing=1 next to the return path', () => {
    expect(googleAuthPath({ returnTo: '/report/abc', marketing: true })).toBe(
      '/auth/google?returnTo=%2Freport%2Fabc&marketing=1',
    );
  });

  it('adds nothing when the box is unchecked or missing', () => {
    expect(googleAuthPath({ marketing: false })).toBe('/auth/google');
    expect(googleAuthPath({ returnTo: '/report/abc', marketing: false })).toBe(
      '/auth/google?returnTo=%2Freport%2Fabc',
    );
    expect(googleAuthPath({})).not.toContain('marketing');
  });
});

describe('OAuth return path', () => {
  const back = '/oauth/authorize?client_id=https%3A%2F%2Fa.example%2Fc&state=x';
  it('keeps the authorize URL after password sign-in', () => {
    expect(postLoginPath({ returnTo: back })).toBe(back);
  });
  it('keeps the authorize URL through Google', () => {
    expect(googleAuthPath({ returnTo: back })).toBe(
      `/auth/google?returnTo=${encodeURIComponent(back)}`,
    );
  });
});

describe('needsFullPageLoad', () => {
  it('is true for server-handled OAuth paths', () => {
    expect(needsFullPageLoad('/oauth/authorize?client_id=x&state=y')).toBe(true);
  });
  it('is false for SPA routes', () => {
    expect(needsFullPageLoad('/dashboard')).toBe(false);
    expect(needsFullPageLoad('/pricing?plan=pro')).toBe(false);
  });
});
