import { describe, it, expect, vi } from 'vitest';
import { renderToString } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Router } from 'wouter';
import { DomainDeleteSection } from './domain-delete-section';

vi.mock('@/lib/queryClient', () => ({ apiRequest: vi.fn() }));

function render() {
  return renderToString(
    <QueryClientProvider client={new QueryClient()}>
      <Router ssrPath="/domains/d1">
        <DomainDeleteSection domainId="d1" hostname="hdrobots.com" />
      </Router>
    </QueryClientProvider>,
  ).replace(/<!-- -->/g, '');
}

describe('DomainDeleteSection', () => {
  it('offers a way to delete the site and says what it does', () => {
    const html = render();

    expect(html).toContain('data-testid="button-delete-site"');
    expect(html).toContain('Removes hdrobots.com and its site analyses from your sites');
    expect(html).toContain('frees a site slot on your plan');
  });

  it('asks before deleting: the button opens a confirmation, it does not delete', () => {
    const html = render();

    // The trigger is a Radix dialog trigger, so a click opens the dialog
    // instead of firing the delete directly.
    expect(html).toMatch(
      /data-testid="button-delete-site"[^>]*aria-haspopup="dialog"|aria-haspopup="dialog"[^>]*data-testid="button-delete-site"/,
    );
  });
});
