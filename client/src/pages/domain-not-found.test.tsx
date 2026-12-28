import { describe, it, expect, vi } from 'vitest';
import { renderToString } from 'react-dom/server';
import { Router } from 'wouter';

vi.mock('@/lib/queryClient', () => ({
  apiRequest: vi.fn(),
  queryClient: {},
  ApiError: class extends Error {},
}));

import { DomainNotFound } from './domain-dashboard';

describe('DomainNotFound', () => {
  it('tells the user the site is gone and links back to their sites', () => {
    const html = renderToString(
      <Router ssrPath="/domains/missing">
        <DomainNotFound />
      </Router>,
    );

    expect(html).toContain('Site not found');
    expect(html).toContain('may have been deleted');
    expect(html).toContain('href="/dashboard/domains"');
  });
});

describe('DomainNotFound when signed out', () => {
  it('asks a signed-out visitor to sign in and comes back to this site afterwards', () => {
    const html = renderToString(
      <Router ssrPath="/domains/d1">
        <DomainNotFound signedOut returnTo="/domains/d1" />
      </Router>,
    ).replace(/&amp;/g, '&');

    expect(html).toContain('Sign in to see this site');
    expect(html).toContain('href="/auth/login?returnTo=%2Fdomains%2Fd1"');
    expect(html).not.toContain('Site not found');
  });
});
