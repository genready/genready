import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderToString } from 'react-dom/server';
import { selfHost } from '@/lib/self-host';
import { ApiEndpointTable } from './api-endpoint-table';

vi.mock('@/lib/self-host', () => ({ selfHost: vi.fn(() => null) }));

const text = () => renderToString(<ApiEndpointTable />).replace(/<[^>]+>/g, '');

afterEach(() => {
  vi.mocked(selfHost).mockReturnValue(null);
});

describe('the table of all endpoints', () => {
  it('shows the AI visibility and bot endpoints', () => {
    const table = text();
    expect(table).toContain('Read how often AI answers name a site');
    expect(table).toContain('/api/v1/domains/:id/visibility/list');
    expect(table).toContain('/api/v1/domains/:id/ai-bots');
    expect(table).toContain('/api/v1/clients/:id/report');
  });

  it('has no agency endpoints in a self-hosted copy', () => {
    vi.mocked(selfHost).mockReturnValue({ address: 'http://192.0.2.7:3030' } as never);
    const table = text();
    expect(table).toContain('/api/v1/domains/:id/ai-bots');
    expect(table).not.toContain('/api/v1/clients');
  });
});
