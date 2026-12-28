import { afterEach, describe, expect, it, vi } from 'vitest';
import { isKnownAppPath } from '@shared/appRoutes';
import { docsLink, isCurrent, MAIN_LINKS, PRODUCT_LINKS, shownLinks } from './public-nav';

afterEach(() => vi.unstubAllEnvs());

describe('the links of the public pages', () => {
  it.each([...PRODUCT_LINKS, ...MAIN_LINKS, docsLink()])('$href is a real page', ({ href }) => {
    expect(isKnownAppPath(href)).toBe(true);
  });

  it('marks the page that is open, and the pages below it', () => {
    const blog = { href: '/blog', label: 'Blog' };
    expect(isCurrent(blog, '/blog')).toBe(true);
    expect(isCurrent(blog, '/blog/a-post')).toBe(true);
    expect(isCurrent(blog, '/pricing')).toBe(false);
    expect(isCurrent(blog, '/blogger')).toBe(false);
  });

  it.each(['/help', '/help/llms-txt-file', '/docs/api', '/docs/mcp', '/support'])(
    'marks Docs and help on %s',
    (location) => expect(isCurrent(docsLink(), location)).toBe(true),
  );

  it('a self-hosted copy has the guides only', () => {
    vi.stubEnv('SELF_HOSTED', '1');
    expect(docsLink()).toEqual({ href: '/docs/api', label: 'Docs' });
    expect(shownLinks([...PRODUCT_LINKS, ...MAIN_LINKS])).toEqual([]);
  });

  it('the cloud has all links', () => {
    vi.stubEnv('SELF_HOSTED', undefined);
    expect(docsLink()).toEqual({ href: '/help', label: 'Docs and help' });
    expect(shownLinks(MAIN_LINKS)).toEqual(MAIN_LINKS);
  });
});
