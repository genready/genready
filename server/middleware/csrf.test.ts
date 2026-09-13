import { describe, it, expect } from 'vitest';
import { shouldSkipCsrf } from './csrf';

describe('shouldSkipCsrf', () => {
  it.each([
    '/auth/google/',
    '/auth/google/callback',
    '/api/webhook/stripe',
    '/api/polar/webhooks',
    '/api/v1/analyze',
    '/mcp/tools',
    '/api/health',
    '/api/status',
    '/api/events',
  ])('exempts %s', (path) => {
    expect(shouldSkipCsrf(path)).toBe(true);
  });

  it.each([
    '/api/admin/settings',
    '/api/auth/login',
    '/api/cms/articles',
    '/api/profile/avatar',
    '/api/support',
  ])('does not exempt %s', (path) => {
    expect(shouldSkipCsrf(path)).toBe(false);
  });

  it('requires a prefix match, not a substring match', () => {
    // Each of these contains an exempt string mid-path, but does not start
    // with it - a substring check (rather than startsWith) would wrongly
    // wave these through.
    expect(shouldSkipCsrf('/api/admin/api/health/override')).toBe(false);
    expect(shouldSkipCsrf('/api/mirror/api/v1/proxy')).toBe(false);
    expect(shouldSkipCsrf('/api/not-a-webhook/api/events')).toBe(false);
  });
});
