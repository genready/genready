import { describe, it, expect, vi } from 'vitest';
import { renderToString } from 'react-dom/server';
import { Router } from 'wouter';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { PLANS } from '@shared/plans';
import WordPress from './wordpress';

vi.mock('@/components/header', () => ({ Header: () => null }));
vi.mock('@/components/footer', () => ({ Footer: () => null }));

const html = renderToString(
  <QueryClientProvider client={new QueryClient()}>
    <Router ssrPath="/wordpress">
      <WordPress />
    </Router>
  </QueryClientProvider>,
).replace(/<!-- -->/g, '');

describe('WordPress page', () => {
  it('states the site count of the Agency plan from the plan table', () => {
    expect(html).toContain(
      `The ${PLANS.agency10.label} plan includes ${PLANS.agency10.monitoredDomains} to ${PLANS.agency50.monitoredDomains} sites`,
    );
  });

  it('links to the plugin in the WordPress.org directory', () => {
    expect(html).toContain('href="https://wordpress.org/plugins/genready/"');
    expect(html).toContain('GenReady is free in the WordPress.org plugin directory.');
    expect(html).not.toContain('is coming to the WordPress.org');
  });
});
