import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderToString } from 'react-dom/server';
import { Router } from 'wouter';
import { isKnownAppPath } from '@shared/appRoutes';
import { FOOTER_GROUPS } from '@/lib/public-nav';
import { Footer } from './footer';

afterEach(() => vi.unstubAllEnvs());

const render = (): string =>
  renderToString(
    <Router ssrPath="/pricing">
      <Footer />
    </Router>,
  );

const hrefsOf = (html: string): string[] =>
  [...html.matchAll(/<a [^>]*href="([^"]*)"/g)].map((m) => m[1]);

/** The links of each group, by the label of its <nav>. */
const groupsOf = (html: string): Record<string, string[]> =>
  Object.fromEntries(
    [...html.matchAll(/<nav[^>]*aria-label="([^"]*)"[^>]*>(.*?)<\/nav>/gs)].map((m) => [
      m[1],
      hrefsOf(m[2]),
    ]),
  );

describe('the footer of the cloud', () => {
  it('has four groups of public pages', () => {
    expect(groupsOf(render())).toEqual({
      Product: [
        '/site-scans',
        '/ai-visibility',
        '/ai-bot-visits',
        '/js-rendering',
        '/wordpress',
        '/how-the-score-works',
        '/for-agencies',
        '/pricing',
      ],
      Learn: ['/blog', '/help', '/docs/api', '/docs/mcp'],
      Company: ['/support', '/bot'],
      Legal: ['/privacy', '/terms', '/refund'],
    });
  });

  it('has no page of the app', () => {
    const hrefs = hrefsOf(render());
    expect(hrefs).not.toContain('/api-keys');
    expect(hrefs).not.toContain('/scheduled-scans');
  });

  it.each(FOOTER_GROUPS.flatMap(({ links }) => links))('$href is a real page', ({ href }) => {
    expect(isKnownAppPath(href)).toBe(true);
  });
});

describe('the footer of a self-hosted copy', () => {
  it('has the guides and the source code, and no groups', () => {
    vi.stubEnv('SELF_HOSTED', '1');
    const html = render();
    expect(groupsOf(html)).toEqual({});
    expect(html).toContain('Source code');
    expect(hrefsOf(html)).toContain('/docs/api');
    expect(hrefsOf(html)).not.toContain('/pricing');
  });
});
