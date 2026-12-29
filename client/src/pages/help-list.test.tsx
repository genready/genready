import { describe, it, expect, vi } from 'vitest';
import { renderToString } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Router } from 'wouter';

// The page chrome pulls in auth and navigation state that has nothing to do
// with how articles are grouped.
vi.mock('@/components/header', () => ({ Header: () => null }));
vi.mock('@/components/footer', () => ({ Footer: () => null }));

import HelpList from './help-list';

function article(slug: string, helpCategory: string | null, helpOrder = 0) {
  return {
    id: slug,
    title: `Title ${slug}`,
    slug,
    excerpt: null,
    category: 'help',
    helpCategory,
    helpOrder,
    status: 'published',
    publishedAt: null,
    createdAt: '2026-01-01T00:00:00Z',
  };
}

// Rendered the way SSR renders it: the list is already in the query cache
// under the key server/ssr/routes.ts prefetches.
function render(articles: ReturnType<typeof article>[]) {
  const qc = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
  qc.setQueryData(['/api/articles', 'help'], { articles, total: articles.length });
  return renderToString(
    <QueryClientProvider client={qc}>
      <Router ssrPath="/help">
        <HelpList />
      </Router>
    </QueryClientProvider>,
  );
}

describe('HelpList', () => {
  it('links the guides and the support', () => {
    const html = render([]);
    for (const href of ['/docs/api', '/docs/mcp', '/support']) {
      expect(html).toContain(`href="${href}"`);
    }
  });

  it('links every article, including ones with no category', () => {
    const articles = [
      article('understanding-your-scores', 'getting-started'),
      article('llms-txt-file', 'machine-readable'),
      article('brand-new-article', null),
      article('from-a-newer-deploy', 'not-a-category-yet'),
    ];
    const html = render(articles);
    for (const a of articles) expect(html).toContain(`href="/help/${a.slug}"`);
    expect(html).toContain('More articles');
  });

  it('renders categories from article data, in display order, and hides empty ones', () => {
    const html = render([
      article('report-not-loading', 'troubleshooting'),
      article('bot-access-rules', 'crawlability'),
    ]);
    expect(html.indexOf('id="crawlability"')).toBeGreaterThan(-1);
    expect(html.indexOf('id="crawlability"')).toBeLessThan(html.indexOf('id="troubleshooting"'));
    expect(html).not.toContain('id="agent-readiness"');
    expect(html).not.toContain('More articles');
  });

  it('links each section from a Browse by topic bar', () => {
    const html = render([
      article('bot-access-rules', 'crawlability'),
      article('report-not-loading', 'troubleshooting'),
    ]);
    expect(html).toContain('aria-label="Help topics"');
    expect(html).toContain('href="#crawlability"');
    expect(html).toContain('href="#troubleshooting"');
    expect(html).toContain('id="crawlability"');
  });

  it('shows Getting started as the Start here cards', () => {
    const html = render([article('understanding-your-scores', 'getting-started')]);
    expect(html).toContain('Start here');
    expect(html).toContain('id="getting-started"');
    expect(html).not.toContain('>Getting started</h2>');
  });
});
