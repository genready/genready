import { describe, it, expect } from 'vitest';
import { collectSitemapEntries } from '../services/sitemapCollect';

const urlset = (urls: string[]) =>
  `<?xml version="1.0"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urls.map((u) => `<url><loc>${u}</loc></url>`).join('')}</urlset>`;
const index = (maps: string[]) =>
  `<?xml version="1.0"?><sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${maps.map((m) => `<sitemap><loc>${m}</loc></sitemap>`).join('')}</sitemapindex>`;

// 10 child sitemaps of 1,000 URLs each behind one index.
function site() {
  const children = Array.from({ length: 10 }, (_, i) => `https://s.test/sm-${i}.xml`);
  const fetched: string[] = [];
  const fetcher = async (url: string) => {
    fetched.push(url);
    if (url === 'https://s.test/index.xml') return { content: index(children) };
    const i = Number(url.match(/sm-(\d+)/)?.[1]);
    return {
      content: urlset(Array.from({ length: 1000 }, (_, j) => `https://s.test/p/${i}-${j}`)),
    };
  };
  return { fetcher, fetched };
}

describe('collectSitemapEntries', () => {
  // The Verge: 50,359 URLs collected against a 20,000 cap, which later
  // pushed the server past its memory limit.
  it('stops at the cap inside a sitemap index', async () => {
    const { fetcher, fetched } = site();
    const { entries } = await collectSitemapEntries(['https://s.test/index.xml'], fetcher, 2500);
    expect(entries.size).toBe(2500);
    // Stops fetching once full: the index plus 3 children, not all 10.
    expect(fetched).toHaveLength(4);
  });

  it('collects everything under the cap and records each URL source', async () => {
    const { fetcher } = site();
    const { entries, sourceByUrl } = await collectSitemapEntries(
      ['https://s.test/index.xml'],
      fetcher,
      50_000,
    );
    expect(entries.size).toBe(10_000);
    expect(sourceByUrl.get('https://s.test/p/3-7')).toBe('https://s.test/sm-3.xml');
  });

  it('reads a plain sitemap and skips a missing one', async () => {
    const fetcher = async (url: string) =>
      url.endsWith('a.xml')
        ? { content: urlset(['https://s.test/x', 'https://s.test/y']) }
        : { content: null };
    const { entries } = await collectSitemapEntries(
      ['https://s.test/missing.xml', 'https://s.test/a.xml'],
      fetcher,
      10,
    );
    expect([...entries.keys()]).toEqual(['https://s.test/x', 'https://s.test/y']);
  });

  it.each([
    ['error', true],
    ['not_found', false],
  ] as const)(
    'says if a sitemap of an index could not be read (%s: %s)',
    async (status, unread) => {
      const fetcher = async (url: string) =>
        url.endsWith('index.xml')
          ? { content: index(['https://s.test/a.xml']), status: 'success' as const }
          : { content: null, status };
      const result = await collectSitemapEntries(['https://s.test/index.xml'], fetcher, 10);
      expect(result.unread).toBe(unread);
    },
  );
});
