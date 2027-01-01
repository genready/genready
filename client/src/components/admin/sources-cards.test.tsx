import { describe, expect, it } from 'vitest';
import { renderToString } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { Sources } from '@shared/trafficSources';
import { SourcesCards } from './sources-cards';

const SOURCES: Sources = {
  sources: [
    { kind: 'search', name: 'Google search', visitors: 12, scans: 5, signups: 1 },
    { kind: 'search', name: 'Bing search', visitors: 3, scans: 0, signups: 0 },
    { kind: 'direct', name: 'Direct or unknown', visitors: 2, scans: 1, signups: 4 },
    { kind: 'campaign', name: 'mail', visitors: 1, scans: 0, signups: 0 },
  ],
  countries: [
    { country: 'DE', visitors: 9, scans: 2, signups: 0 },
    { country: null, visitors: 1, scans: 0, signups: 0 },
    { country: 'IN', visitors: 0, scans: 0, signups: 3 },
  ],
};

function render(data?: Sources): string {
  const client = new QueryClient();
  if (data) client.setQueryData(['/api/admin/analytics/sources?range=7d'], data);
  return renderToString(
    <QueryClientProvider client={client}>
      <SourcesCards period="range=7d" />
    </QueryClientProvider>,
  ).replace(/<!-- -->/g, '');
}
const cells = (html: string) =>
  [...html.matchAll(/<t[dh](?: [^>]*)?>(.*?)<\/t[dh]>/g)].map(([, cell]) => cell);
/** The text of each bar: its name and its number. */
const bars = (html: string, label: string) =>
  [
    ...html
      .split(`aria-label="${label}: visitors"`)[1]
      .split('</ul>')[0]
      .matchAll(/<li>(.*?)<\/li>/g),
  ].map(([, bar]) =>
    bar
      .replace(/<[^>]*>/g, ' ')
      .trim()
      .split(/\s{2,}/),
  );

describe('SourcesCards', () => {
  it('has a bar for each kind of source that brought a visitor', () => {
    expect(bars(render(SOURCES), 'Where visitors come from')).toEqual([
      ['Search engines', '15'],
      ['Campaign links', '1'],
      ['Direct or unknown', '2'],
    ]);
  });

  it('has each source and each country with its numbers', () => {
    const html = render(SOURCES);
    expect(cells(html)).toEqual([
      ...['Source', 'Visitors', 'Scans', 'Sign-ups'],
      ...['Google search', '12', '5', '1'],
      ...['Bing search', '3', '0', '0'],
      ...['Direct or unknown', '2', '1', '4'],
      ...['mail (campaign)', '1', '0', '0'],
      ...['Country', 'Visitors', 'Scans', 'Sign-ups'],
      ...['Germany', '9', '2', '0'],
      ...['Unknown', '1', '0', '0'],
      ...['India', '0', '0', '3'],
    ]);
    expect(bars(html, 'Countries')).toEqual([
      ['Germany', '9'],
      ['Unknown', '1'],
    ]);
    // The license of the data asks for it.
    expect(html).toContain('https://www.nro.net');
  });

  it('puts the rows after the tenth in a closed part', () => {
    const sources = Array.from({ length: 13 }, (_, i) => ({
      ...{ kind: 'site' as const, name: `site-${i}.example` },
      ...{ visitors: 20 - i, scans: 0, signups: 0 },
    }));
    const html = render({ sources, countries: [] });
    const closed = html.slice(html.indexOf('<details'), html.indexOf('</details'));
    expect(closed).toContain('3 more');
    expect(closed).toContain('site-10.example');
    expect(closed).not.toContain('site-9.example');
  });

  it('says when there is nothing, and shows no zero while it loads', () => {
    expect(render({ sources: [], countries: [] })).toContain('No visitor and no sign-up');
    expect(render()).toContain('Loading');
  });
});
