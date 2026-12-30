import { describe, it, expect, vi, beforeEach } from 'vitest';
vi.mock('../db', () => ({ db: {}, pool: {} }));
vi.mock('../storage', () => ({
  storage: {
    getArticleBySlug: vi.fn(async () => undefined),
    getArticles: vi.fn(async () => ({ articles: [], total: 0 })),
    getBlogSubcategories: vi.fn(async () => []),
  },
}));

import { createMarkdownMiddleware, prefersMarkdown } from './markdown';
import { cacheClear, cacheGet, MD_KEY_PREFIX } from './htmlCache';
import { storage } from '../storage';

const AGENT_ACCEPT = 'text/markdown, text/html;q=0.9, */*;q=0.8';
const BROWSER_ACCEPT = 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8';

function fakeRes() {
  const res: any = { statusCode: 200, headers: {} as Record<string, string>, body: '', locals: {} };
  res.status = (c: number) => {
    res.statusCode = c;
    return res;
  };
  res.set = (k: any, v?: any) => {
    if (typeof k === 'object') Object.assign(res.headers, k);
    else res.headers[k] = v;
    return res;
  };
  res.send = (b: string) => {
    res.body = b;
    return res;
  };
  return res;
}

const get = (url: string, accept: string | undefined = AGENT_ACCEPT) =>
  ({ originalUrl: url, method: 'GET', headers: accept ? { accept } : {} }) as any;

const PAGE_HTML =
  '<div><nav><a href="/">Home</a> <a href="/pricing">Pricing</a></nav>' +
  '<main><h1>Pricing</h1><p>Scans and scores are free and unlimited for every site you own.</p>' +
  '<button>Start free</button><script>window.x=1</script></main>' +
  '<footer>Copyright GenReady</footer></div>';

const ARTICLE = {
  slug: 'markdown-content-negotiation',
  title: 'Markdown for agents',
  excerpt: 'Send a markdown version of your pages.',
  content:
    '<h2>What we check</h2><p>We send the page request again with an Accept header for markdown.</p><ul><li>Status 200</li></ul>',
  category: 'help',
  status: 'published',
  featuredImage: null,
};

beforeEach(() => {
  cacheClear();
  process.env.SSR_ROUTES = '*';
  vi.mocked(storage.getArticleBySlug).mockResolvedValue(undefined);
  vi.mocked(storage.getArticles).mockResolvedValue({ articles: [], total: 0 } as any);
});

describe('prefersMarkdown', () => {
  it.each([
    [AGENT_ACCEPT, true],
    ['text/markdown', true],
    ['text/html, text/markdown', true],
    [BROWSER_ACCEPT, false],
    ['*/*', false],
    ['text/markdown;q=0.5, text/html', false],
    ['text/markdown;q=0', false],
    ['TEXT/MARKDOWN; charset=utf-8', true],
    ['text/markdown;q=0.9, text/html;q=0.9', true],
    ['text/markdown, text/html;q=0', true],
    ['*/*;q=1, text/markdown;q=0.1', false],
    ['text/*, text/markdown;q=0.1', false],
    ['', false],
    [undefined, false],
  ])('%s -> %s', (accept, expected) => {
    expect(prefersMarkdown(accept)).toBe(expected);
  });
});

describe('markdown middleware', () => {
  const mw = () => createMarkdownMiddleware({ renderApp: async () => PAGE_HTML });

  it('passes a browser request through to the HTML renderer', async () => {
    const next = vi.fn();
    const res = fakeRes();
    await mw()(get('/pricing', BROWSER_ACCEPT), res, next);
    expect(next).toHaveBeenCalled();
    expect(res.body).toBe('');
  });

  it('serves the <main> of a static page as markdown, without nav, footer, buttons or scripts', async () => {
    const res = fakeRes();
    await mw()(get('/pricing'), res, vi.fn());
    expect(res.statusCode).toBe(200);
    expect(res.headers['Content-Type']).toBe('text/markdown; charset=utf-8');
    expect(res.headers['Vary']).toBe('Accept');
    expect(res.headers['Cache-Control']).toContain('public');
    expect(res.body).toContain('# Pricing');
    expect(res.body).toContain('Scans and scores are free');
    expect(res.body).not.toMatch(/Home|Copyright|Start free|window\.x/);
    expect(res.body.trimStart().startsWith('<')).toBe(false);
  });

  it('starts a guide with its title and not with the breadcrumb', async () => {
    const page = PAGE_HTML.replace(
      '<main>',
      '<main><nav aria-label="Breadcrumb"><a href="/">Home</a><span>Pricing</span></nav>',
    ).replace('</main>', '<nav aria-label="Related pages"><a href="/bot">Our bot</a></nav></main>');
    const res = fakeRes();
    await createMarkdownMiddleware({ renderApp: async () => page })(get('/pricing'), res, vi.fn());
    expect(res.body).toMatch(/^# Pricing\n/);
    expect(res.body).toContain('[Our bot](/bot)');
  });

  it('serves a published article from its stored HTML', async () => {
    vi.mocked(storage.getArticleBySlug).mockResolvedValue(ARTICLE as any);
    const res = fakeRes();
    await mw()(get('/help/markdown-content-negotiation'), res, vi.fn());
    expect(res.body).toContain('# Markdown for agents');
    expect(res.body).toContain('Send a markdown version of your pages.');
    expect(res.body).toContain('## What we check');
    expect(res.body).toContain('- Status 200');
    expect(res.body).toContain('https://genready.ai/help/markdown-content-negotiation');
    expect(res.body.replace(/\s/g, '').length).toBeGreaterThan(50);
  });

  it('keeps tables as markdown tables', async () => {
    vi.mocked(storage.getArticleBySlug).mockResolvedValue({
      ...ARTICLE,
      content:
        '<p>Prices below.</p><table><thead><tr><th>Tool</th><th>Price</th></tr></thead>' +
        '<tbody><tr><td>A | B</td><td>$5</td></tr></tbody></table>',
    } as any);
    const res = fakeRes();
    await mw()(get('/help/markdown-content-negotiation'), res, vi.fn());
    expect(res.body).toContain('| Tool | Price |\n| --- | --- |\n| A \\| B | $5 |');
  });

  it('does not serve a draft or missing article', async () => {
    vi.mocked(storage.getArticleBySlug).mockResolvedValue({ ...ARTICLE, status: 'draft' } as any);
    const next = vi.fn();
    const res = fakeRes();
    await mw()(get('/help/markdown-content-negotiation'), res, next);
    expect(next).toHaveBeenCalled();
    expect(res.body).toBe('');
  });

  it('serves a list page as a markdown list of published articles', async () => {
    vi.mocked(storage.getArticles).mockResolvedValue({ articles: [ARTICLE], total: 1 } as any);
    const res = fakeRes();
    await mw()(get('/help'), res, vi.fn());
    expect(res.body).toMatch(/^# Docs and help\n/);
    expect(res.body).toContain(
      '- [Markdown for agents](https://genready.ai/help/markdown-content-negotiation): Send a markdown version of your pages.',
    );
  });

  it('escapes link text and encodes slugs in the list', async () => {
    vi.mocked(storage.getArticles).mockResolvedValue({
      articles: [
        { ...ARTICLE, title: 'Use [x] links', slug: 'a)b c', excerpt: 'Line one\nline two' },
      ],
      total: 1,
    } as any);
    const res = fakeRes();
    await mw()(get('/help'), res, vi.fn());
    expect(res.body).toContain(
      '- [Use \\[x\\] links](https://genready.ai/help/a%29b%20c): Line one line two',
    );
  });

  it('caches under the md: key and serves the second request from the cache', async () => {
    const renderApp = vi.fn(async () => PAGE_HTML);
    const m = createMarkdownMiddleware({ renderApp });
    await m(get('/pricing'), fakeRes(), vi.fn());
    const res = fakeRes();
    await m(get('/pricing/'), res, vi.fn());
    expect(renderApp).toHaveBeenCalledTimes(1);
    expect(res.body).toContain('# Pricing');
    expect(res.headers['Content-Type']).toBe('text/markdown; charset=utf-8');
    expect(res.headers['Vary']).toBe('Accept');
    expect(cacheGet(`${MD_KEY_PREFIX}/pricing`)).toContain('# Pricing');
  });

  it('passes through routes that SSR_ROUTES does not enable, non-GET requests and app routes', async () => {
    process.env.SSR_ROUTES = '/privacy';
    for (const req of [
      get('/pricing'),
      { ...get('/privacy'), method: 'POST' },
      get('/dashboard'),
    ]) {
      const next = vi.fn();
      await mw()(req, fakeRes(), next);
      expect(next).toHaveBeenCalled();
    }
  });

  it('falls back to HTML instead of a 500 when rendering throws', async () => {
    const m = createMarkdownMiddleware({
      renderApp: async () => {
        throw new Error('boom');
      },
    });
    const next = vi.fn();
    const res = fakeRes();
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    await m(get('/pricing'), res, next);
    err.mockRestore();
    expect(next).toHaveBeenCalled();
    expect(res.body).toBe('');
  });

  it('falls back to HTML when a page has no <main> content', async () => {
    const m = createMarkdownMiddleware({ renderApp: async () => '<div>No main here</div>' });
    const next = vi.fn();
    await m(get('/pricing'), fakeRes(), next);
    expect(next).toHaveBeenCalled();
  });

  it('calls next() on malformed percent-encoding', async () => {
    const next = vi.fn();
    await mw()(get('/blog/%zz'), fakeRes(), next);
    expect(next).toHaveBeenCalled();
  });
});
