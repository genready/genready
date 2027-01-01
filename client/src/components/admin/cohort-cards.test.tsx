import { describe, expect, it } from 'vitest';
import type { ReactNode } from 'react';
import { renderToString } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ActivationCard } from './activation-card';
import { ReturnCard } from './return-card';
import type { Cohorts } from './use-cohorts';

const none = { accounts: 0, activated: 0 };
const COHORTS: Cohorts = {
  exactFrom: '2026-12-31',
  rows: [
    { week: '2026-12-28', accounts: 0, activated: 0, active: [] },
    { week: '2026-12-14', accounts: 2, activated: 2, active: [0] },
    { week: '2026-12-07', accounts: 5, activated: 1, active: [2, 1] },
  ],
  total: {
    accounts: 7,
    activated: 3,
    medianHoursToFirstScan: 2.5,
    origins: {
      web: { accounts: 3, activated: 1 },
      claude: { accounts: 4, activated: 2 },
      claude_code: none,
      chatgpt: none,
      other_agent: none,
      wordpress: none,
      invite: none,
    },
    active: [
      { accounts: 7, active: 2 },
      { accounts: 5, active: 1 },
    ],
    channels: { web: 1, agent: 2, wordpress: 0, api: 0 },
  },
};

function render(card: ReactNode, data?: Cohorts): string {
  const client = new QueryClient();
  if (data) client.setQueryData(['/api/admin/analytics/cohorts?range=90d'], data);
  return renderToString(<QueryClientProvider client={client}>{card}</QueryClientProvider>).replace(
    /<!-- -->/g,
    '',
  );
}
const cells = (html: string) =>
  [...html.matchAll(/<td[^>]*>(.*?)<\/td>/g)].map(([, cell]) => cell.replace(/<[^>]*>/g, ''));
/** The rows of a list of bars: the name and the number. */
const bars = (html: string, label: string) => {
  const start = html.indexOf(`<ul aria-label="${label}"`);
  return [...html.slice(start, html.indexOf('</ul>', start)).matchAll(/<li>(.*?)<\/li>/g)].map(
    ([, row]) =>
      row
        .replace(/<[^>]*>/g, '|')
        .split('|')
        .filter(Boolean),
  );
};

describe('ActivationCard', () => {
  const html = render(<ActivationCard period="range=90d" />, COHORTS);

  it('starts with the one number, without a percentage for a small group', () => {
    expect(html).toContain('3 of 7');
    expect(html).not.toMatch(/\(\d+%\)/);
    expect(html).toContain('Half of them finished the first scan in 2.5 hours or less.');
    expect(html).toContain('a finished scan within 7 days');
  });

  it('shows the activation by where the accounts started, without the empty ones', () => {
    expect(bars(html, 'Activated, by where the account started')).toEqual([
      ['Website', '1 of 3'],
      ['Claude', '2 of 4'],
    ]);
  });

  it('has the numbers of the chart in a table, the newest week first', () => {
    const table = html.slice(html.indexOf('The accounts of each week'), html.indexOf('</table>'));
    expect(cells(table)).toEqual([
      ...['28 Dec 2026', '0', '0 of 0'],
      ...['14 Dec 2026', '2', '2 of 2'],
      ...['7 Dec 2026', '5', '1 of 5'],
    ]);
  });

  it('says so when nobody signed up, and shows no zero while it loads', () => {
    const empty = { ...COHORTS, total: { ...COHORTS.total, ...none } };
    expect(render(<ActivationCard period="range=90d" />, empty)).toContain('Nobody signed up');
    expect(render(<ActivationCard period="range=90d" />)).toContain('Loading');
  });
});

describe('ReturnCard', () => {
  const html = render(<ReturnCard period="range=90d" />, COHORTS);

  it('shows how many came back in each week after the sign-up, and where', () => {
    expect(bars(html, 'Came back in the weeks after the sign-up')).toEqual([
      ['Week 1', '2 of 7'],
      ['Week 2', '1 of 5'],
    ]);
    expect(bars(html, 'Where they work when they come back')).toEqual([
      ['Website', '1'],
      ['AI agent', '2'],
      ['WordPress plugin', '0'],
      ['API', '0'],
    ]);
    expect(html).toContain('Exact from 31 Dec 2026 on.');
  });

  it('has each week of sign-ups in a table, with an empty cell for a week that is not complete', () => {
    expect(cells(html)).toEqual([
      ...['14 Dec 2026', '0 of 2', ''],
      ...['7 Dec 2026', '2 of 5', '1 of 5'],
    ]);
  });

  it('asks for a longer period when no week is complete', () => {
    const empty = { ...COHORTS, total: { ...COHORTS.total, active: [] } };
    expect(render(<ReturnCard period="range=90d" />, empty)).toContain('Choose a longer period.');
  });
});
