import { describe, it, expect, vi } from 'vitest';
import { renderToString } from 'react-dom/server';
import { Router } from 'wouter';

vi.mock('@/lib/queryClient', () => ({ apiRequest: vi.fn(), queryClient: {} }));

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
    expect(html).toContain('href="/domains"');
  });
});
