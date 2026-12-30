import { afterEach, describe, expect, it, vi } from 'vitest';
import { load, type CheerioAPI } from 'cheerio';
import { renderToString } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Router, Route } from 'wouter';
import { HELP_CATEGORIES } from '@shared/helpCategories';

vi.mock('@/components/header', () => ({ Header: () => null }));
vi.mock('@/components/footer', () => ({ Footer: () => null }));

import ApiDocs from '@/pages/api-docs';
import ArticlePage from '@/pages/article';
import HelpList from '@/pages/help-list';
import McpDocs from '@/pages/mcp-docs';
import Support from '@/pages/support';

afterEach(() => vi.unstubAllEnvs());

const article = (slug: string, category: 'help' | 'blog', helpCategory: string | null) => ({
  id: slug,
  title: `Title ${slug}`,
  slug,
  content: '<h2>One</h2><p>Body</p><h3>Two</h3><p>More</p>',
  excerpt: null,
  category,
  helpCategory,
  helpOrder: 0,
  status: 'published',
  featuredImage: null,
  publishedAt: '2026-09-01T00:00:00Z',
  createdAt: '2026-09-01T00:00:00Z',
  updatedAt: '2026-09-01T00:00:00Z',
});
const HELP = [
  article('bot-access-rules', 'help', 'crawlability'),
  article('sitemaps', 'help', 'crawlability'),
  article('llms-txt-file', 'help', 'machine-readable'),
  article('loose', 'help', null),
];
const POST = article('a-post', 'blog', null);

/** What the server sends for this page. */
function pageAt(path: string): CheerioAPI {
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
  client.setQueryData(['/api/articles', 'help'], { articles: HELP, total: HELP.length });
  client.setQueryData(['/api/articles', 'blog'], { articles: [POST], total: 1 });
  for (const one of [...HELP, POST])
    client.setQueryData(['/api/articles', one.category, one.slug], one);
  return load(
    renderToString(
      <QueryClientProvider client={client}>
        <Router ssrPath={path}>
          <Route path="/help" component={HelpList} />
          <Route path="/help/:slug" component={ArticlePage} />
          <Route path="/blog/:slug" component={ArticlePage} />
          <Route path="/docs/api" component={ApiDocs} />
          <Route path="/docs/mcp" component={McpDocs} />
          <Route path="/support" component={Support} />
        </Router>
      </QueryClientProvider>,
    ),
  );
}

/** The index on the left: its links, the open page, and the topic that shows its articles. */
function indexOf($: CheerioAPI) {
  const nav = $('nav[aria-label="Docs and help"], nav[aria-label="Docs"]');
  const articles = nav.find('li li a');
  const hrefs = (links: ReturnType<typeof nav.find>) =>
    links.toArray().map((el) => $(el).attr('href'));
  return {
    count: nav.length,
    links: hrefs(nav.find('a').not(articles)),
    current: hrefs(nav.find('[aria-current="page"]')),
    open: [
      ...new Set(articles.toArray().map((el) => $(el).parents('li').eq(1).attr('data-topic'))),
    ],
    articles: hrefs(articles),
  };
}

const LINKS = [
  '/help',
  ...HELP_CATEGORIES.map(({ id }) => `/help#${id}`),
  '/docs/api',
  '/docs/mcp',
  '/support',
];
const idsOf = ($: CheerioAPI) =>
  $('[id]')
    .toArray()
    .map((el) => $(el).attr('id'));

describe('the index of docs and help', () => {
  it.each(['/help', '/help/bot-access-rules', '/help/loose', '/docs/api', '/docs/mcp', '/support'])(
    'is the same on %s, with one open page',
    (path) => {
      const index = indexOf(pageAt(path));
      expect(index.count).toBe(1);
      expect(index.links).toEqual(LINKS);
      expect(index.current).toEqual([path === '/help/loose' ? '/help' : path]);
    },
  );

  it('opens the topic of an article, with its articles', () => {
    const index = indexOf(pageAt('/help/sitemaps'));
    expect(index.open).toEqual(['crawlability']);
    expect(index.articles).toEqual(['/help/bot-access-rules', '/help/sitemaps']);
    expect(indexOf(pageAt('/docs/api')).articles).toEqual([]);
  });

  it('has the guides only in a self-hosted copy', () => {
    vi.stubEnv('SELF_HOSTED', '1');
    vi.stubEnv('PUBLIC_URL', 'http://192.0.2.7:3030');
    const $ = pageAt('/docs/api');
    expect(indexOf($).links).toEqual(['/docs/api', '/docs/mcp']);
    expect($('a[href^="/help"], a[href="/support"]')).toHaveLength(0);
  });

  it('is not on a blog article', () => {
    const $ = pageAt('/blog/a-post');
    expect(indexOf($).count).toBe(0);
    expect($('h1').text()).toBe('Title a-post');
  });

  it('has a closed menu with the same links for small screens', () => {
    const button = pageAt('/docs/mcp')('button[aria-haspopup="menu"]');
    expect(button.text()).toBe('Docs and help');
    expect(button.attr('aria-expanded')).toBe('false');
  });
});

describe('the five pages', () => {
  it.each([
    ['/help', 'Docs and help'],
    ['/help/sitemaps', 'Title sitemaps'],
    ['/docs/api', 'GenReady API'],
    ['/docs/mcp', 'GenReady MCP Server'],
    ['/support', 'How can we help?'],
  ])('%s has one title, in the main part', (path, title) => {
    const $ = pageAt(path);
    expect($('h1')).toHaveLength(1);
    expect($('main')).toHaveLength(1);
    expect($('main h1').text()).toBe(title);
  });

  // Addresses with these anchors are in the app, in articles and in other people's notes.
  it.each([
    [
      '/docs/api',
      'quick-start authentication base-url endpoints all-endpoints fix-scopes fix-loop webhook-endpoints rate-limits errors examples playground sdks',
    ],
    [
      '/docs/mcp',
      'what-is-mcp chatgpt claude hermes installation tools sample-report conversations troubleshooting',
    ],
  ])('%s keeps each anchor, and lists it under "On this page"', (path, ids) => {
    const $ = pageAt(path);
    expect(idsOf($)).toEqual(expect.arrayContaining(ids.split(' ')));
    const listed = $('nav[aria-label="On this page"] a')
      .toArray()
      .map((el) => $(el).attr('href'));
    expect(listed).toEqual(ids.split(' ').map((id) => `#${id}`));
    for (const id of ids.split(' ')) expect($(`#${id}`).attr('class')).toContain('scroll-mt-24');
  });

  it('lists the headings of a help article under "On this page"', () => {
    const $ = pageAt('/help/sitemaps');
    const links = $('nav[aria-label="On this page"] a').toArray();
    expect(links.map((el) => $(el).attr('href'))).toEqual(['#one', '#two']);
    // One menu for a small window, not a second list in the article.
    expect($('details a[href="#one"]')).toHaveLength(1);
    expect($.text()).not.toContain('table of contents');
  });

  it('gives each topic of the index a place on the help page', () => {
    const ids = idsOf(pageAt('/help'));
    expect(ids).toEqual(expect.arrayContaining(['crawlability', 'machine-readable']));
    expect(new Set(ids).size).toBe(ids.length);
  });
});
