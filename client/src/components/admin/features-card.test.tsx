import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderToString } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const { selfHost } = vi.hoisted(() => ({ selfHost: vi.fn(() => false) }));
vi.mock('@/lib/self-host', () => ({ selfHost }));
import { FeaturesCard, type FeatureRow } from './features-card';

const ROWS: FeatureRow[] = [
  { id: 'pdf', label: 'Downloaded a PDF', accounts: 0 },
  { id: 'page_scan', label: 'Page scan finished', accounts: 1 },
  { id: 'checkout', label: 'Started a checkout', accounts: 9 },
];

function render(): string {
  const client = new QueryClient();
  client.setQueryData(['/api/admin/analytics/features?range=7d'], ROWS);
  return renderToString(
    <QueryClientProvider client={client}>
      <FeaturesCard period="range=7d" />
    </QueryClientProvider>,
  ).replace(/<!-- -->/g, '');
}
describe('FeaturesCard', () => {
  afterEach(() => selfHost.mockReturnValue(false));

  it('has the most used feature first, and names the ones that nobody used', () => {
    const html = render();
    const [bars, rest] = [html.slice(0, html.indexOf('</ul>')), html.slice(html.indexOf('</ul>'))];
    expect(bars.indexOf('Started a checkout')).toBeGreaterThan(0);
    expect(bars.indexOf('Started a checkout')).toBeLessThan(bars.indexOf('Page scan finished'));
    expect(bars).toContain('>9<');
    expect(bars).not.toContain('Downloaded a PDF');
    expect(rest).toContain('Nobody used these in this period');
    expect(rest).toContain('Downloaded a PDF');
  });

  it('has no checkout on a self-hosted copy', () => {
    selfHost.mockReturnValue(true);
    expect(render()).not.toContain('checkout');
  });
});
