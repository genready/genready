import { describe, it, expect } from 'vitest';
import type { ClassifiedUrl } from '../services/siteAnalysisService';
import {
  clusterSections,
  knownVariable,
  sectionLabel,
  MAX_SECTIONS,
} from '../services/sectionClusterer';

const u = (url: string, pageType: ClassifiedUrl['pageType'], lastmod?: string): ClassifiedUrl => ({
  url,
  pageType,
  lastmod,
});
const sigs = (urls: any[]) =>
  clusterSections(urls)
    .map((s) => s.signature)
    .sort();

describe('knownVariable', () => {
  it('recognises years, dates, ints, uuids and long hex', () => {
    expect(knownVariable('2019')).toBe('{year}');
    expect(knownVariable('2026-08-23')).toBe('{date}');
    expect(knownVariable('12345')).toBe('{id}');
    expect(knownVariable('3f2504e0-4f89-11d3-9a0c-0305e82c3301')).toBe('{uuid}');
    expect(knownVariable('a1b2c3d4e5f6')).toBe('{id}');
    expect(knownVariable('my-post')).toBeNull();
  });
});

describe('clusterSections', () => {
  it('collapses a blog with a year hierarchy into one section', () => {
    const urls = [
      ...Array.from({ length: 30 }, (_, i) => u(`https://x.com/blog/2019/post-${i}`, 'blog_post')),
      ...Array.from({ length: 30 }, (_, i) => u(`https://x.com/blog/2024/post-${i}`, 'blog_post')),
    ];
    expect(sigs(urls)).toEqual(['blog_post:/blog/{year}/{slug}']);
  });

  it('collapses 20 shop categories into one product section', () => {
    const cats = Array.from({ length: 20 }, (_, i) => `cat${i}`);
    const urls = cats.flatMap((c) =>
      Array.from({ length: 10 }, (_, i) => u(`https://x.com/shop/${c}/item-${i}`, 'product')),
    );
    expect(sigs(urls)).toEqual(['product:/shop/{category}/{slug}']);
  });

  it('keeps a two-branch docs site as two sections', () => {
    const urls = [
      ...Array.from({ length: 54 }, (_, i) =>
        u(`https://x.com/docs/api/page-${i}`, 'documentation'),
      ),
      ...Array.from({ length: 34 }, (_, i) =>
        u(`https://x.com/docs/guides/page-${i}`, 'documentation'),
      ),
    ];
    expect(sigs(urls)).toEqual([
      'documentation:/docs/api/{slug}',
      'documentation:/docs/guides/{slug}',
    ]);
  });

  it('collapses top-level marketing slugs into one section', () => {
    const names = ['about', 'pricing', 'careers', 'team', 'contact-us', 'partners'];
    const urls = names.map((n) => u(`https://x.com/${n}`, 'informational'));
    expect(sigs(urls)).toEqual(['informational:/{slug}']);
  });

  it('strips a leading locale segment so variants cluster together', () => {
    const urls = [
      ...Array.from({ length: 10 }, (_, i) => u(`https://x.com/en/blog/p-${i}`, 'blog_post')),
      ...Array.from({ length: 10 }, (_, i) => u(`https://x.com/fr/blog/p-${i}`, 'blog_post')),
    ];
    expect(sigs(urls)).toEqual(['blog_post:/blog/{slug}']);
  });

  it('handles a flat structureless sitemap without crashing', () => {
    const urls = Array.from({ length: 500 }, (_, i) =>
      u(`https://x.com/page-${i}`, 'informational'),
    );
    const out = clusterSections(urls);
    expect(out).toHaveLength(1);
    expect(out[0].urls).toHaveLength(500);
  });

  it('handles a single-page site', () => {
    const out = clusterSections([u('https://x.com/', 'homepage')]);
    expect(out).toHaveLength(1);
    expect(out[0].skeleton).toBe('/');
  });

  it('returns an empty array for no input', () => {
    expect(clusterSections([])).toEqual([]);
  });

  it('folds sections below MIN_SECTION_SIZE into an Other bucket', () => {
    const urls = [
      ...Array.from({ length: 20 }, (_, i) => u(`https://x.com/blog/p-${i}`, 'blog_post')),
      u('https://x.com/lonely/one', 'informational'),
      u('https://x.com/solo/two', 'informational'),
    ];
    const out = clusterSections(urls);
    const other = out.find((s) => s.label.startsWith('Other'));
    expect(other).toBeDefined();
    expect(other!.urls).toHaveLength(2);
  });

  it('never returns more than MAX_SECTIONS', () => {
    const urls = Array.from({ length: 60 }, (_, i) =>
      Array.from({ length: 5 }, (_, j) =>
        u(`https://x.com/s${i}/deep${i}/p-${j}`, 'informational'),
      ),
    ).flat();
    expect(clusterSections(urls).length).toBeLessThanOrEqual(MAX_SECTIONS);
  });

  it('assigns every input URL to exactly one section', () => {
    const urls = [
      ...Array.from({ length: 40 }, (_, i) => u(`https://x.com/blog/p-${i}`, 'blog_post')),
      ...Array.from({ length: 12 }, (_, i) => u(`https://x.com/docs/api/d-${i}`, 'documentation')),
      u('https://x.com/', 'homepage'),
    ];
    const total = clusterSections(urls).reduce((n, s) => n + s.urls.length, 0);
    expect(total).toBe(urls.length);
  });

  it('C1: gives colliding same-page-type sections distinct labels', () => {
    // The spec's own motivating collision: two page templates that fail
    // differently (/blog/{slug} and /news/{slug}) both carry pageType
    // blog_post, so sectionLabel alone renders both as "Blog posts".
    const urls = [
      ...Array.from({ length: 30 }, (_, i) => u(`https://x.com/blog/p-${i}`, 'blog_post')),
      ...Array.from({ length: 10 }, (_, i) => u(`https://x.com/news/p-${i}`, 'blog_post')),
    ];
    const out = clusterSections(urls);
    const labels = out.map((s) => s.label);
    // No duplicate labels - the curation table keys checkbox aria-labels off
    // this, and a Playwright getByRole('checkbox', { name }) needs it unique.
    expect(new Set(labels).size).toBe(labels.length);

    const blog = out.find((s) => s.skeleton === '/blog/{slug}')!;
    const news = out.find((s) => s.skeleton === '/news/{slug}')!;
    expect(blog).toBeDefined();
    expect(news).toBeDefined();
    expect(blog.label).not.toBe(news.label);
    // The larger section (blog, 30 pages) keeps the plain label; the smaller
    // colliding one (news, 10 pages) is the one that gets disambiguated.
    expect(blog.label).toBe('Blog posts');
    expect(news.label).toBe('Blog posts - News');
  });

  it('C2: keeps the homepage as its own section instead of folding it into Other', () => {
    const urls = [
      u('https://x.com/', 'homepage'),
      ...Array.from({ length: 20 }, (_, i) => u(`https://x.com/blog/p-${i}`, 'blog_post')),
    ];
    const out = clusterSections(urls);
    const homepage = out.find((s) => s.pageType === 'homepage');
    expect(homepage).toBeDefined();
    // Below MIN_SECTION_SIZE (a single page) but never folded into "Other
    // homepage" - it keeps its own row and its readable label/skeleton.
    expect(homepage!.label).toBe('Homepage');
    expect(homepage!.skeleton).toBe('/');
    expect(homepage!.urls).toHaveLength(1);
  });

  it('R2: guarantees unique labels when a within-group rename would produce a duplicate skeleton depth (blog/news/archive-news)', () => {
    // Reproduction from the residual review: /blog/{slug} and /news/{slug}
    // collide on the initial label "Blog posts" and the smaller one (news)
    // gets renamed to "Blog posts - News" by the within-group pass - which
    // then collides with /archive/news/{slug}, an entirely separate section
    // whose own last-literal label was independently "Blog posts - News"
    // all along. A within-group-only pass cannot see this collision because
    // /archive/news/{slug} was never part of the "Blog posts" group.
    const urls = [
      ...Array.from({ length: 30 }, (_, i) => u(`https://x.com/blog/p-${i}`, 'blog_post')),
      ...Array.from({ length: 10 }, (_, i) => u(`https://x.com/news/p-${i}`, 'blog_post')),
      ...Array.from({ length: 5 }, (_, i) => u(`https://x.com/archive/news/p-${i}`, 'blog_post')),
    ];
    const out = clusterSections(urls);
    const labels = out.map((s) => s.label);
    expect(new Set(labels).size).toBe(labels.length);

    const blog = out.find((s) => s.skeleton === '/blog/{slug}')!;
    const news = out.find((s) => s.skeleton === '/news/{slug}')!;
    const archiveNews = out.find((s) => s.skeleton === '/archive/news/{slug}')!;
    expect(blog).toBeDefined();
    expect(news).toBeDefined();
    expect(archiveNews).toBeDefined();
    expect(blog.label).toBe('Blog posts');
    expect(news.label).toBe('Blog posts - News');
    expect(archiveNews.label).toBe('Blog posts - News (2)');
  });

  it('R2: guarantees unique labels when a renamed label collides with an untouched section (docs/api/ref-api)', () => {
    // The nastier reproduction: a *renamed* label collides with an untouched
    // section whose original label already had that exact form. /docs/{slug}
    // and /api/{slug} collide on the initial label "Documentation"; the
    // smaller one (api) gets renamed to "Documentation - API". That exact
    // string is already the independently-computed label of
    // /ref/api/{slug}, which was never part of any colliding initial group,
    // so a within-group pass has no way to detect the clash.
    const urls = [
      ...Array.from({ length: 30 }, (_, i) => u(`https://x.com/docs/p-${i}`, 'documentation')),
      ...Array.from({ length: 10 }, (_, i) => u(`https://x.com/api/p-${i}`, 'documentation')),
      ...Array.from({ length: 20 }, (_, i) => u(`https://x.com/ref/api/p-${i}`, 'documentation')),
    ];
    const out = clusterSections(urls);
    const labels = out.map((s) => s.label);
    expect(new Set(labels).size).toBe(labels.length);

    const docs = out.find((s) => s.skeleton === '/docs/{slug}')!;
    const api = out.find((s) => s.skeleton === '/api/{slug}')!;
    const refApi = out.find((s) => s.skeleton === '/ref/api/{slug}')!;
    expect(docs).toBeDefined();
    expect(api).toBeDefined();
    expect(refApi).toBeDefined();
    expect(docs.label).toBe('Documentation');
    expect(refApi.label).toBe('Documentation - API');
    expect(api.label).toBe('Documentation - API (2)');
  });

  it('R3: the homepage exemption does not disarm the keep.length === 0 fallback for the other sections', () => {
    // Reproduction from the residual review. Every non-homepage section here
    // is below MIN_SECTION_SIZE (2 pages each), so without a homepage the
    // "everything is small, keep the real structure" fallback would fire and
    // preserve all four real sections. The homepage exemption guarantees
    // `keep` is never literally empty once a homepage exists (the homepage
    // itself always survives the fold), which - if the fallback condition is
    // a bare `keep.length === 0` - disarms it: the homepage's mere presence
    // then causes every other small section to fold into "Other X" buckets,
    // working against the very finding the homepage exemption was added to
    // fix. The fallback must fire whenever `keep` contains nothing but the
    // homepage, not only when it is empty.
    const withHomepage = [
      u('https://x.com/', 'homepage'),
      u('https://x.com/blog/a', 'blog_post'),
      u('https://x.com/blog/b', 'blog_post'),
      u('https://x.com/docs/a', 'documentation'),
      u('https://x.com/docs/b', 'documentation'),
    ];
    const out = clusterSections(withHomepage);

    const other = out.filter((s) => s.label.startsWith('Other'));
    expect(other).toHaveLength(0);

    const homepage = out.find((s) => s.pageType === 'homepage');
    expect(homepage).toBeDefined();
    expect(homepage!.label).toBe('Homepage');

    // Every real section is preserved as its own row, matching what happens
    // when the homepage is absent from the input entirely.
    const nonHomepage = out.filter((s) => s.pageType !== 'homepage');
    expect(nonHomepage.length).toBeGreaterThanOrEqual(2);
    expect(nonHomepage.every((s) => s.urls.length > 0)).toBe(true);
    const totalUrls = out.reduce((n, s) => n + s.urls.length, 0);
    expect(totalUrls).toBe(withHomepage.length);
  });
});

describe('sectionLabel', () => {
  it('names sections readably', () => {
    expect(sectionLabel('blog_post', '/blog/{slug}')).toBe('Blog posts');
    expect(sectionLabel('documentation', '/docs/api/{slug}')).toBe('Documentation - API');
    expect(sectionLabel('informational', '/{slug}')).toBe('Top-level pages');
    expect(sectionLabel('homepage', '/')).toBe('Homepage');
  });
});
