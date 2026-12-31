import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderToString } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const { selfHost } = vi.hoisted(() => ({ selfHost: vi.fn(() => false) }));
vi.mock('@/lib/self-host', () => ({ selfHost }));
import { FeaturesCard, type FeatureRow } from './features-card';

const ROWS: FeatureRow[] = [
  { id: 'pdf', label: 'Downloaded a PDF', accounts7: 0, accounts30: 0 },
  { id: 'page_scan', label: 'Page scan finished', accounts7: 4, accounts30: 9 },
  { id: 'checkout', label: 'Started a checkout', accounts7: 1, accounts30: 2 },
];

function render(): string {
  const client = new QueryClient();
  client.setQueryData(['/api/admin/analytics/features'], ROWS);
  return renderToString(
    <QueryClientProvider client={client}>
      <FeaturesCard />
    </QueryClientProvider>,
  ).replace(/<!-- -->/g, '');
}
const cells = (html: string) =>
  [...html.matchAll(/<td[^>]*>(.*?)<\/td>/g)].map(([, cell]) => cell.replace(/<[^>]*>/g, ''));

describe('FeaturesCard', () => {
  afterEach(() => selfHost.mockReturnValue(false));

  it('keeps the order of the server and shows a feature that nobody used', () => {
    expect(cells(render())).toEqual([
      ...['Downloaded a PDF', '0', '0'],
      ...['Page scan finished', '4', '9'],
      ...['Started a checkout', '1', '2'],
    ]);
  });

  it('has no checkout on a self-hosted copy', () => {
    selfHost.mockReturnValue(true);
    expect(render()).not.toContain('checkout');
  });
});
