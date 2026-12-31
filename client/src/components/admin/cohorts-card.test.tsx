import { describe, expect, it } from 'vitest';
import { renderToString } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { CohortsCard, type Cohorts } from './cohorts-card';

const origin = (accounts: number, activated: number) => ({ accounts, activated });
const COHORTS: Cohorts = {
  exactFrom: '2027-01-03',
  rows: [
    {
      week: '2026-12-14',
      accounts: 0,
      activated: 0,
      origins: { web: origin(0, 0), agent: origin(0, 0), wordpress: origin(0, 0) },
      medianHoursToFirstScan: null,
      active: [0],
      channels: { web: 0, agent: 0, api: 0 },
    },
    {
      week: '2026-12-07',
      accounts: 5,
      activated: 1,
      origins: { web: origin(3, 1), agent: origin(2, 0), wordpress: origin(0, 0) },
      medianHoursToFirstScan: 2.5,
      active: [2, 1],
      channels: { web: 1, agent: 2, api: 0 },
    },
  ],
};

function render(data?: Cohorts): string {
  const client = new QueryClient();
  if (data) client.setQueryData(['/api/admin/analytics/cohorts'], data);
  return renderToString(
    <QueryClientProvider client={client}>
      <CohortsCard />
    </QueryClientProvider>,
  ).replace(/<!-- -->/g, '');
}
const cells = (html: string) =>
  [...html.matchAll(/<t[dh][^>]*>(.*?)<\/t[dh]>/g)].map(([, cell]) => cell.replace(/<[^>]*>/g, ''));

describe('CohortsCard', () => {
  const html = render(COHORTS);
  const returnAt = html.indexOf('>Return<');
  const [start, back] = [html.slice(0, returnAt), html.slice(returnAt)];

  it('shows the activation of each week, with where the accounts started', () => {
    expect(start).toContain('New accounts and activation');
    const row = cells(start);
    expect(row.slice(0, 7)).toEqual([
      'Week from',
      'New accounts',
      'Activated',
      'Website',
      'AI agent',
      'WordPress',
      'Median time to first scan',
    ]);
    expect(row.slice(14)).toEqual([
      '2026-12-07',
      '5',
      '1 of 5',
      '1 of 3',
      '0 of 2',
      '0 of 0',
      '2.5 h',
    ]);
    expect(start).not.toContain('%)');
  });

  it('shows how many come back, with an empty cell for a week that is not complete', () => {
    expect(back).toContain('Exact from 2027-01-03. Older weeks show fewer accounts.');
    const row = cells(back);
    expect(row).toEqual([
      ...['Week from', 'Week 1', 'Week 2', 'Website', 'AI agent', 'API'],
      ...['2026-12-14', '0 of 0', '', '0', '0', '0'],
      ...['2026-12-07', '2 of 5', '1 of 5', '1', '2', '0'],
    ]);
  });

  it('says what activated means', () => {
    expect(start).toContain('a finished scan within 7 days');
    expect(start).toContain('An account younger than 7 days can still become activated.');
  });

  it('shows no zero while it loads', () => {
    expect(render()).toContain('Loading');
  });
});
