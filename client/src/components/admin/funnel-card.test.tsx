import { describe, expect, it } from 'vitest';
import { renderToString } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { FunnelCard, type Funnel, type SourceRow } from './funnel-card';

const FUNNEL: Funnel = {
  days: [
    { date: '2027-01-08', visitors: 40, scans: 9, reports: 7, gate: 4, signups: 2, paid: 0 },
    { date: '2027-01-09', visitors: 412, scans: 88, reports: 61, gate: 31, signups: 23, paid: 3 },
  ],
  totals: { visitors: 452, scans: 97, reports: 68, gate: 35, signups: 25, paid: 3 },
  visitorsSince: null,
};

const SOURCES: SourceRow[] = [
  { source: 'news.example', visitors: 12, scans: 5, signups: 1 },
  { source: 'utm:mail', visitors: 3, scans: 0, signups: 0 },
];

function render(data?: Funnel, sources: SourceRow[] = SOURCES): string {
  const client = new QueryClient();
  if (data) client.setQueryData(['/api/admin/analytics/funnel?range=7d'], data);
  client.setQueryData(['/api/admin/analytics/sources?range=7d'], sources);
  return renderToString(
    <QueryClientProvider client={client}>
      <FunnelCard period="range=7d" />
    </QueryClientProvider>,
  ).replace(/<!-- -->/g, '');
}

describe('FunnelCard', () => {
  it('shows the 6 steps in order with their totals', () => {
    const html = render(FUNNEL);
    const steps = [
      'Visitors',
      'Started a scan',
      'Opened a report',
      'Saw the sign-up prompt',
      'Signed up',
      'Started a paid plan',
    ];
    const totals = html.slice(0, html.indexOf('<details'));
    const places = steps.map((step) => totals.indexOf(step));
    expect(places).toEqual([...places].sort((a, b) => a - b));
    expect(places).not.toContain(-1);
    for (const value of [452, 97, 68, 35, 25, 3]) expect(totals).toContain(`>${value}<`);
  });

  it('has each day in a closed table, the newest first', () => {
    const html = render(FUNNEL);
    const table = html.slice(html.indexOf('<details'), html.indexOf('</details'));
    expect(table).not.toMatch(/^<details[^>]* open/);
    expect(table.indexOf('2027-01-09')).toBeLessThan(table.indexOf('2027-01-08'));
    expect(table).toContain('412');
  });

  it('says what it counts', () => {
    const html = render(FUNNEL);
    expect(html).toContain('A visitor scrolled, clicked or typed, and counts once a day.');
    expect(html).not.toContain('Visitors are known');
    expect(html).toContain('href="/internal-browser"');
    expect(html).toContain('People without an account');
    expect(html).toContain('A visitor cannot be followed from one day to the next.');
  });

  it('has no visitor number for a day before the count started', () => {
    const [before, first] = FUNNEL.days;
    const html = render({
      ...FUNNEL,
      days: [{ ...before, visitors: 0 }, first],
      visitorsSince: '2027-01-09',
    });
    expect(html).toContain('Visitors are known from 2027-01-09 on.');
    const row = (day: string) => html.slice(html.indexOf(`>${day}<`)).split('</tr>')[0];
    expect(row('2027-01-08')).toContain('>-<');
    expect(row('2027-01-09')).not.toContain('>-<');
  });

  it('shows where the people come from', () => {
    const cells = (html: string) =>
      [
        ...html
          .slice(html.indexOf('>Sources<'), html.indexOf('<details'))
          .matchAll(/<t[dh](?: [^>]*)?>(.*?)<\/t[dh]>/g),
      ].map(([, cell]) => cell);
    expect(cells(render(FUNNEL))).toEqual([
      ...['Source', 'Visitors', 'Started a scan', 'Signed up'],
      ...['news.example', '12', '5', '1'],
      ...['utm:mail', '3', '0', '0'],
    ]);
    expect(render(FUNNEL)).toContain('A visitor who came directly is in no row.');
    expect(render(FUNNEL, [])).toContain('No visitor came from another site in this period.');
  });

  it('shows no zero while it loads', () => {
    expect(render()).toContain('Loading');
  });
});
