import { describe, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';
import { renderToString } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

// The real dialog renders into the body, which a render to a string does not have.
vi.mock('@/components/ui/dialog', () => {
  const Part = ({ children }: { children?: ReactNode }) => <div>{children}</div>;
  return {
    Dialog: ({ open, children }: { open: boolean; children: ReactNode }) =>
      open ? <div>{children}</div> : null,
    DialogContent: Part,
    DialogHeader: Part,
    DialogTitle: Part,
    DialogDescription: Part,
  };
});
import { AccountsDialog, type AccountRow, type AccountFilter } from './accounts-dialog';

const ROWS: AccountRow[] = [
  {
    id: 'u1',
    email: 'ann@example.com',
    plan: 'pro1',
    createdAt: '2026-12-08T09:00:00.000Z',
    activated: true,
    origin: 'claude',
    lastActiveAt: '2026-12-20T09:00:00.000Z',
    channels: ['web', 'agent'],
  },
  {
    id: 'u2',
    email: 'bob@example.com',
    plan: 'free',
    createdAt: '2026-12-09T09:00:00.000Z',
    activated: false,
    origin: 'web',
    lastActiveAt: null,
    channels: [],
  },
];

function render(filter: AccountFilter | null, rows?: AccountRow[], key = ''): string {
  const client = new QueryClient();
  if (rows) client.setQueryData([`/api/admin/analytics/accounts?${key}&range=7d`], rows);
  return renderToString(
    <QueryClientProvider client={client}>
      <AccountsDialog title="Not activated" filter={filter} period="range=7d" onClose={() => {}} />
    </QueryClientProvider>,
  ).replace(/<!-- -->/g, '');
}
const cells = (html: string) =>
  [...html.matchAll(/<td[^>]*>(.*?)<\/td>/g)].map(([, cell]) => cell.replace(/<[^>]*>/g, ''));

describe('AccountsDialog', () => {
  it('is closed without a filter', () => {
    expect(render(null)).toBe('');
  });

  it('has one row for each account of the filter', () => {
    const html = render(
      { week: '2026-12-07', activated: false },
      ROWS,
      'week=2026-12-07&activated=false',
    );
    expect(html).toContain('Not activated');
    expect(cells(html)).toEqual([
      ...[
        'ann@example.com',
        'pro1',
        '2026-12-08',
        'Claude',
        'Yes',
        '2026-12-20',
        'Website, AI agent',
      ],
      ...['bob@example.com', 'free', '2026-12-09', 'Website', 'No', '-', '-'],
    ]);
  });

  it('says when no account is left, and when it loads', () => {
    expect(render({ feature: 'pdf' }, [], 'feature=pdf')).toContain('No account');
    expect(render({ feature: 'pdf' })).toContain('Loading');
  });
});
