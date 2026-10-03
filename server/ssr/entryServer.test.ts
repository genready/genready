import { describe, it, expect, vi } from 'vitest';
vi.mock('../db', () => ({ db: {}, pool: {} }));

describe('entry-server render', () => {
  it('renders a static route to HTML containing its content', async () => {
    const { render } = await import('@/entry-server');
    const { createQueryClient } = await import('@/lib/queryClient');
    const html = await render('/privacy', createQueryClient());
    expect(html.length).toBeGreaterThan(0);
    expect(html.toLowerCase()).toContain('privacy');
  });

  it('renders different routes to different HTML', async () => {
    const { render } = await import('@/entry-server');
    const { createQueryClient } = await import('@/lib/queryClient');
    const a = await render('/privacy', createQueryClient());
    const b = await render('/terms', createQueryClient());
    expect(a).not.toBe(b);
  });

  // Closes a coverage hole confirmed in Task 4 review: article.tsx's
  // render-scope fixes live in child components that only execute when React
  // renders them, so the import-only test could not catch a regression there.
  // Reverting a fix left the whole Task 4 suite green.
  //
  // NOTE: with no data prefetched, this alone does not reach those child
  // components - ArticlePage's render stays on its `isLoading` branch (a bare
  // spinner div) until a query resolves, and renderToString never waits for
  // that. Verified empirically while building this test: reverting the
  // ShareButtons fix to `window.location.href` left this assertion (and the
  // other two above) green, because ShareButtons/ArticleJsonLd/
  // BreadcrumbJsonLd/ArticleMeta never executed. The next test seeds the
  // query cache so the loaded branch actually renders; that is the one that
  // closes the gap. This test is kept as-is (required baseline: render an
  // article route without throwing).
  it('renders an article route without touching browser globals', async () => {
    const { render } = await import('@/entry-server');
    const { createQueryClient } = await import('@/lib/queryClient');
    await expect(render('/blog/any-slug', createQueryClient())).resolves.toBeTypeOf('string');
  });

  // The actual regression-catcher: seed the exact cache entry ArticlePage
  // reads (queryKey: ['/api/articles', category, slug]) so the render skips
  // the isLoading/not-found gates and reaches the branch that mounts
  // ShareButtons, ArticleJsonLd, BreadcrumbJsonLd, and ArticleMeta - the
  // components Task 4 fixed. Verified by reverting the ShareButtons fix and
  // re-running this test: React's legacy renderToString does not run error
  // boundary recovery (getDerivedStateFromError never fires here), so a
  // `window is not defined` thrown by any of those components propagates
  // straight out of render() as a rejection - the `await render(...)` call
  // below throws before either assertion executes. The `not.toContain`
  // assertion is defensive for a future streaming-SSR renderer where such an
  // error might instead be swallowed into an ErrorBoundary fallback.
  it('renders a loaded article and exercises its SEO/share child components', async () => {
    const { render } = await import('@/entry-server');
    const { createQueryClient } = await import('@/lib/queryClient');

    const queryClient = createQueryClient();
    queryClient.setQueryData(['/api/articles', 'blog', 'any-slug'], {
      id: 'test-article-id',
      title: 'Mutation Check Canary Article',
      slug: 'any-slug',
      content: '<p>Body content for the mutation check.</p>',
      excerpt: 'A short excerpt for the mutation check.',
      category: 'blog',
      status: 'published',
      authorId: null,
      featuredImage: null,
      metaTitle: null,
      metaDescription: null,
      publishedAt: '2026-01-01T00:00:00.000Z',
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    });

    const html = await render('/blog/any-slug', queryClient);

    expect(html).toContain('Mutation Check Canary Article');
    expect(html).not.toContain('Something went wrong');
  });

  it('renders the report placeholder without touching browser globals', async () => {
    const { renderReportShell } = await import('@/entry-server');
    const html = renderReportShell();
    expect(html).toContain('Loading report...');
    expect(html).toContain('aria-busy="true"');
    expect(html).toMatch(/<img src="[^"]+\.png"/);
    // Static markup: no React hydration comments for the client to trip over.
    expect(html).not.toContain('<!--');
  });
});
