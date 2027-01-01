import { expect, it } from 'vitest';
import { renderToString } from 'react-dom/server';
import { TopDomainsCard } from './top-domains-card';

it('has the name of each site below its column', () => {
  const html = renderToString(
    <TopDomainsCard
      domains={[
        { domain: 'first.example', count: 8 },
        { domain: 'second.example', count: 4 },
      ]}
    />,
  );
  const columns = [...html.matchAll(/<li.*?<\/li>/g)].map(([column]) =>
    column
      .replace(/<wbr\/>|<!-- -->/g, '')
      .replace(/<[^>]*>/g, '|')
      .split('|')
      .filter(Boolean),
  );
  expect(columns).toEqual([
    ['8', 'first.example'],
    ['4', 'second.example'],
  ]);
  expect(renderToString(<TopDomainsCard domains={[]} />)).toContain('No scan in this period.');
});
