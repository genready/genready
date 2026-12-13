import { describe, it, expect, vi } from 'vitest';

vi.mock('../auth', async () => {
  const { createHmac } = await import('crypto');
  return {
    deriveSubKey: (label: string) =>
      createHmac('sha256', 'test-only-dummy-secret-0123456789abcdef0123').update(label).digest(),
  };
});

import { signEmailLink, verifyEmailLink } from '../services/emailLinkToken';

const PURPOSE = 'regression-alerts-unsubscribe' as const;

describe('signed email links', () => {
  it('verifies a token it signed', () => {
    const token = signEmailLink('user-1', PURPOSE);
    expect(verifyEmailLink('user-1', PURPOSE, token)).toBe(true);
  });

  it('is stable for the same user and purpose', () => {
    expect(signEmailLink('user-1', PURPOSE)).toBe(signEmailLink('user-1', PURPOSE));
  });

  it('rejects the token for another user id', () => {
    const token = signEmailLink('user-1', PURPOSE);
    expect(verifyEmailLink('user-2', PURPOSE, token)).toBe(false);
  });

  it('rejects a token with one character changed', () => {
    const token = signEmailLink('user-1', PURPOSE);
    const changed = (token[0] === 'A' ? 'B' : 'A') + token.slice(1);
    expect(verifyEmailLink('user-1', PURPOSE, changed)).toBe(false);
  });

  it('rejects an empty or short token without throwing', () => {
    expect(verifyEmailLink('user-1', PURPOSE, '')).toBe(false);
    expect(verifyEmailLink('user-1', PURPOSE, 'abc')).toBe(false);
  });
});
