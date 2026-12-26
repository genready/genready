import { afterEach, describe, it, expect, vi } from 'vitest';
import { renderToString } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Router } from 'wouter';
import { DomainSiteMenu, deleteSiteCopy } from './domain-site-menu';

vi.mock('@/lib/queryClient', () => ({ apiRequest: vi.fn() }));

function render(node: React.ReactNode) {
  return renderToString(
    <QueryClientProvider client={new QueryClient()}>
      <Router ssrPath="/domains/d1">{node}</Router>
    </QueryClientProvider>,
  ).replace(/<!-- -->/g, '');
}

describe('DomainSiteMenu', () => {
  it('puts site actions behind a menu button, not a bare delete button', () => {
    const html = render(<DomainSiteMenu domainId="d1" hostname="hdrobots.com" />);

    expect(html).toContain('data-testid="button-site-menu"');
    expect(html).toContain('aria-label="Site actions for hdrobots.com"');
    expect(html).toMatch(/aria-haspopup="menu"/);
    // The destructive action only appears after the menu opens.
    expect(html).not.toContain('data-testid="button-delete-site"');
  });
});

describe('deleteSiteCopy', () => {
  afterEach(() => vi.unstubAllEnvs());

  it.each([
    [undefined, true],
    ['1', false],
  ])('with SELF_HOSTED=%s speaks about the verification: %s', (mode, has) => {
    vi.stubEnv('SELF_HOSTED', mode);
    const { description } = deleteSiteCopy('hdrobots.com');
    expect(/verif/.test(description)).toBe(has);
    expect(description).toMatch(/ You can add hdrobots\.com again later\b.*\.$/);
  });

  it('says what deleting removes and what it keeps before the user confirms', () => {
    const copy = deleteSiteCopy('hdrobots.com');

    expect(copy.title).toBe('Delete hdrobots.com?');
    expect(copy.description).toContain('frees a site slot on your plan');
    expect(copy.description).toContain('Reports for individual pages stay in your history');
  });
});
