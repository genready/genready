import { describe, it, expect, vi } from 'vitest';
import { load } from 'cheerio';
import { renderToString } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Router, Route } from 'wouter';

vi.mock('@/components/header', () => ({ Header: () => null }));
vi.mock('@/components/footer', () => ({ Footer: () => null }));

import ArticlePage from './article';

function article(slug: string, helpOrder: number, helpCategory: string | null = 'freshness') {
  return {
    id: slug,
    title: `Title ${slug}`,
    slug,
    content: '<h2>One</h2><p>Body</p><h2>Two</h2><p>More</p>',
    excerpt: null,
    category: 'help' as const,
    helpCategory,
    helpOrder,
    status: 'published' as const,
    authorId: null,
    featuredImage: null,
    metaTitle: null,
    metaDescription: null,
    publishedAt: '2026-09-01T00:00:00Z',
    createdAt: '2026-09-01T00:00:00Z',
    updatedAt: '2026-09-01T00:00:00Z',
  };
}

// Seeded under the same keys server/ssr/routes.ts prefetches for /help/:slug,
// so this renders exactly what a crawler receives.
function render(slug: string, list: ReturnType<typeof article>[]) {
  const qc = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
  qc.setQueryData(['/api/articles', 'help'], { articles: list, total: list.length });
  qc.setQueryData(
    ['/api/articles', 'help', slug],
    list.find((a) => a.slug === slug),
  );
  return renderToString(
    <QueryClientProvider client={qc}>
      <Router ssrPath={`/help/${slug}`}>
        <Route path="/help/:slug" component={ArticlePage} />
      </Router>
    </QueryClientProvider>,
  );
}

/** The index on the left links every topic, so look at the path above the title only. */
const breadcrumb = (html: string) => load(html)('nav[aria-label="Breadcrumb"]').html() ?? '';

const section = [article('first', 10), article('middle', 20), article('last', 30)];

describe('ArticlePage help navigation', () => {
  it('shows the category in the breadcrumb, but not as a fragment URL in JSON-LD', () => {
    const html = render('middle', section);
    expect(breadcrumb(html)).toContain('href="/help#freshness"');
    expect(html).not.toContain('https://genready.ai/help#freshness');
  });

  it('links the previous and next articles in the section', () => {
    const html = render('middle', section);
    expect(html).toMatch(/href="\/help\/first"[^>]*rel="prev"|rel="prev"[^>]*href="\/help\/first"/);
    expect(html).toMatch(/href="\/help\/last"[^>]*rel="next"|rel="next"[^>]*href="\/help\/last"/);
  });

  it('lists the section with the current article marked', () => {
    const html = render('middle', section);
    expect(html).toContain('In this section');
    expect(html).toMatch(
      /href="\/help\/middle"[^>]*aria-current="page"|aria-current="page"[^>]*href="\/help\/middle"/,
    );
  });

  it('omits section navigation for an article with no category', () => {
    const loose = [article('loose', 0, null), ...section];
    const html = render('loose', loose);
    expect(html).not.toContain('In this section');
    expect(html).not.toContain('rel="next"');
    expect(breadcrumb(html)).not.toContain('help#');
  });
});

// Security audit run-2: a '>' inside a quoted heading attribute ended the old
// heading regex, and the id rewrite turned the rest of the value into markup.
describe('ArticlePage heading ids', () => {
  const payload =
    "<h2 title=\"a>b<meta http-equiv='refresh' content='0;url=https://evil.test'>\">Setup</h2><p>Body</p>";

  it('keeps markup inside a quoted heading attribute as text', () => {
    const a = { ...article('attr', 10), content: payload };
    const $ = load(render('attr', [a]));
    expect($('meta[http-equiv]').length).toBe(0);
    expect($('h2[title]').attr('title')).toContain("<meta http-equiv='refresh'");
  });

  it('still gives the heading its id', () => {
    const a = { ...article('attr', 10), content: payload };
    const $ = load(render('attr', [a]));
    expect($('h2#setup').text()).toBe('Setup');
  });

  // /help/ai-bot-visits#cloudflare: the table of contents must scroll to the id that is in the HTML.
  it('keeps the id that a heading has, and gives the heading no second one', () => {
    const own = {
      ...article('own', 40),
      content: '<h2 id="cloudflare">Fix a rule</h2><p>Body</p><h2>Two</h2><p>More</p>',
    };
    const html = render('own', [...section, own]);
    expect(html).toContain('<h2 id="cloudflare">Fix a rule</h2>');
    expect(html).not.toContain('id="fix-a-rule"');
    expect(html).toContain('<h2 id="two">Two</h2>');
  });

  it('never generates an id that another heading has, also one that comes later', () => {
    const own = {
      ...article('own', 40),
      content: '<h2>Server</h2><h2 id="server">Fix it</h2><h2>Two</h2><h3>Two</h3>',
    };
    const html = render('own', [...section, own]);
    expect(html).toContain(
      '<h2 id="server-1">Server</h2><h2 id="server">Fix it</h2><h2 id="two">Two</h2><h3 id="two-1">Two</h3>',
    );
  });
});
