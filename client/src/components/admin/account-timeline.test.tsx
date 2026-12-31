import { describe, expect, it } from 'vitest';
import { renderToString } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AccountTimeline, type TimelineItem } from './account-timeline';

const ITEMS: TimelineItem[] = [
  { at: '2026-12-09T08:15:00.000Z', kind: 'scan', name: 'page_scan', detail: 'complete' },
  { at: '2026-12-08T23:59:00.000Z', kind: 'event', name: 'page_view', detail: '/dashboard' },
  { at: '2026-12-08T09:00:00.000Z', kind: 'history', name: 'signup', detail: null },
];

function render(items?: TimelineItem[]): string {
  const client = new QueryClient();
  if (items) client.setQueryData(['/api/admin/analytics/accounts/u1/timeline'], { items });
  return renderToString(
    <QueryClientProvider client={client}>
      <AccountTimeline userId="u1" />
    </QueryClientProvider>,
  )
    .replace(/<!-- -->/g, '')
    .replace(/<[^>]*>/g, '|')
    .replace(/\|+/g, '|');
}

describe('AccountTimeline', () => {
  it('has the items below a heading for each UTC day', () => {
    expect(render(ITEMS)).toBe(
      '|2026-12-09|08:15|page_scan|complete|2026-12-08|23:59|page_view|/dashboard|09:00|signup|',
    );
  });

  it('says when there is nothing, and when it loads', () => {
    expect(render([])).toContain('No activity recorded.');
    expect(render()).toContain('Loading');
  });
});
