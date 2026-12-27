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
    '/api/email/regression-alerts/unsubscribe',
    '/api/bot-lists.json',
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

  // Cookie-authenticated routes that change an account, a key or a webhook.
  // A cross-site page must not reach them: a broad entry in CSRF_SKIP_PATHS
  // (such as '/api/keys', which this list once held) would let it rotate a
  // victim's API key or point a webhook at an attacker's server.
  it.each([
    '/api/keys',
    '/api/keys/k1/rotate',
    '/api/webhooks',
    '/api/webhooks/w1',
    '/api/profile/change-password',
    '/api/profile/regression-emails',
    '/api/email/regression-alerts/unsubscribe-x',
    '/api/domains',
    '/api/domains/d1/site-analyses',
    '/api/report/r1',
  ])('keeps %s protected', (path) => {
    expect(shouldSkipCsrf(path)).toBe(false);
  });

  it('exempts only the key-authenticated Den publish route under /api/cms/articles', () => {
    // The Den posts here with a Bearer INTERNAL_API_KEY and no cookie, so it
    // can never carry a CSRF token. The cookie-authenticated CMS routes next
    // to it must stay protected.
    expect(shouldSkipCsrf('/api/cms/articles/publish-from-den')).toBe(true);
    expect(shouldSkipCsrf('/api/cms/articles')).toBe(false);
    expect(shouldSkipCsrf('/api/cms/articles/generate-slug')).toBe(false);
    expect(shouldSkipCsrf('/api/cms/articles/publish-from-den-x')).toBe(false);
  });

  it('requires a prefix match, not a substring match', () => {
    // Each of these contains an exempt string mid-path, but does not start
    // with it - a substring check (rather than startsWith) would wrongly
    // wave these through.
    expect(shouldSkipCsrf('/api/admin/api/health/override')).toBe(false);
    // Account deletion is cookie-authenticated and destructive: never exempt.
    expect(shouldSkipCsrf('/api/account')).toBe(false);
    expect(shouldSkipCsrf('/api/mirror/api/v1/proxy')).toBe(false);
    expect(shouldSkipCsrf('/api/not-a-webhook/api/events')).toBe(false);
  });

  it('exempts a mount point reached without a trailing slash', () => {
    // server/routes.ts does app.use('/mcp', mcpRouter), so agents POST to a
    // bare /mcp. They authenticate with a bearer token and cannot supply a
    // CSRF token, so a prefix-only check against '/mcp/' would 403 every
    // agent call.
    expect(shouldSkipCsrf('/mcp')).toBe(true);
    expect(shouldSkipCsrf('/mcp/messages')).toBe(true);
  });

  it('does not exempt a path that merely starts with an exempt string', () => {
    // '/api/polar/webhooks' is listed without a trailing slash; matching at
    // the segment boundary stops a lookalike route inheriting the exemption.
    expect(shouldSkipCsrf('/api/polar/webhooksX')).toBe(false);
    expect(shouldSkipCsrf('/mcp-admin')).toBe(false);
  });

  it.each(['/api/polar/change', '/api/polar/change/undo', '/api/sites/pick'])(
    'keeps CSRF on the plan change route %s',
    (path) => {
      expect(shouldSkipCsrf(path)).toBe(false);
    },
  );

  it('exempts the OAuth server-to-server endpoints, but only those', () => {
    // /oauth/token and /oauth/revoke are called by the client with no cookie.
    // POST /oauth/authorize is a cookie-authenticated form and stays protected.
    expect(shouldSkipCsrf('/oauth/token')).toBe(true);
    expect(shouldSkipCsrf('/oauth/revoke')).toBe(true);
    expect(shouldSkipCsrf('/oauth/authorize')).toBe(false);
    expect(shouldSkipCsrf('/oauth/revoked')).toBe(false);
    expect(shouldSkipCsrf('/oauth')).toBe(false);
  });
});
