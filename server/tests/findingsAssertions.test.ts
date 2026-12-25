import { describe, it, expect } from 'vitest';
import {
  evaluateAssertion,
  resourceRequests,
  type VerifyResources,
} from '../services/findings/assertions';
import type { Assertion } from '@shared/findings/contract';
import { largeRobotsTxt, longPaths } from './helpers/eventLoopBlock';

const PAGE = 'https://example.com/pricing';

function resources(overrides: Partial<VerifyResources> = {}): VerifyResources {
  return {
    pages: {
      [PAGE]: {
        status: 200,
        finalUrl: PAGE,
        html: '<html><head><meta name="robots" content="index,follow"></head><body><h1>Pricing</h1><img src="a.png" alt="A chart"></body></html>',
      },
    },
    ...overrides,
  };
}

function run(assertion: Assertion, res: VerifyResources = resources()) {
  return evaluateAssertion(assertion, res);
}

describe('resourceRequests', () => {
  it('asks only for what the assertions need', () => {
    const needs = resourceRequests([
      { check: 'robots_allows', bot: 'GPTBot', path: '/pricing' },
      { check: 'h1_count', url: PAGE, eq: 1 },
      { check: 'llms_txt_present', url: 'https://example.com/llms.txt' },
      { check: 'sitemap_valid', url: 'https://example.com/sitemap.xml' },
    ]);

    expect(needs.robotsTxt).toBe(true);
    expect(needs.pageUrls).toEqual([PAGE]);
    expect(needs.llmsTxtUrl).toBe('https://example.com/llms.txt');
    expect(needs.sitemapUrls).toEqual(['https://example.com/sitemap.xml']);
  });

  it('asks for each page once', () => {
    const needs = resourceRequests([
      { check: 'h1_count', url: PAGE, eq: 1 },
      { check: 'jsonld_present', url: PAGE },
    ]);
    expect(needs.pageUrls).toEqual([PAGE]);
  });
});

describe('robots_allows', () => {
  const robots = (text: string) => resources({ robotsTxt: { status: 200, text } });
  const assertion: Assertion = { check: 'robots_allows', bot: 'GPTBot', path: '/pricing' };

  it('passes when the bot may fetch the path', () => {
    expect(run(assertion, robots('User-agent: GPTBot\nAllow: /')).passed).toBe(true);
  });

  it('fails when the bot is disallowed', () => {
    const result = run(assertion, robots('User-agent: GPTBot\nDisallow: /'));
    expect(result.passed).toBe(false);
    expect(result.detail).toContain('GPTBot');
  });

  it('passes when there is no robots.txt at all', () => {
    expect(run(assertion, resources({ robotsTxt: { status: 404, text: '' } })).passed).toBe(true);
  });

  it('cannot pass when robots.txt could not be fetched', () => {
    const result = run(assertion, resources({ robotsTxt: null }));
    expect(result.passed).toBe(false);
    expect(result.detail).toMatch(/could not/i);
  });

  it('is unproven when the rules take too long to check', () => {
    const result = run({ ...assertion, path: longPaths(1)[0] }, robots(largeRobotsTxt(12_000)));
    expect(result.passed).toBe(false);
    expect(result.detail).toMatch(/could not check/i);
    expect(result.detail).not.toContain('blocks');
  });
});

describe('page assertions', () => {
  it('h1_count compares the real count', () => {
    expect(run({ check: 'h1_count', url: PAGE, eq: 1 }).passed).toBe(true);
    expect(run({ check: 'h1_count', url: PAGE, eq: 2 }).passed).toBe(false);
  });

  it('meta_robots_lacks fails when the token is present', () => {
    const blocked = resources({
      pages: {
        [PAGE]: {
          status: 200,
          finalUrl: PAGE,
          html: '<html><head><meta name="robots" content="noindex"></head><body></body></html>',
        },
      },
    });

    expect(run({ check: 'meta_robots_lacks', url: PAGE, token: 'noindex' }, blocked).passed).toBe(
      false,
    );
    expect(run({ check: 'meta_robots_lacks', url: PAGE, token: 'noai' }).passed).toBe(true);
  });

  it('jsonld_present looks for parseable structured data', () => {
    const withJsonLd = resources({
      pages: {
        [PAGE]: {
          status: 200,
          finalUrl: PAGE,
          html: '<html><head><script type="application/ld+json">{"@type":"WebPage","name":"Pricing"}</script></head><body></body></html>',
        },
      },
    });

    expect(run({ check: 'jsonld_present', url: PAGE }).passed).toBe(false);
    expect(run({ check: 'jsonld_present', url: PAGE }, withJsonLd).passed).toBe(true);
  });

  it('jsonld_has_type checks the type and its required properties', () => {
    const product = resources({
      pages: {
        [PAGE]: {
          status: 200,
          finalUrl: PAGE,
          html: '<script type="application/ld+json">{"@graph":[{"@type":"Product","name":"Pro","offers":{"@type":"Offer"}}]}</script>',
        },
      },
    });

    expect(
      run(
        { check: 'jsonld_has_type', url: PAGE, type: 'Product', requiredProps: ['name'] },
        product,
      ).passed,
    ).toBe(true);
    expect(
      run({ check: 'jsonld_has_type', url: PAGE, type: 'Product', requiredProps: ['sku'] }, product)
        .passed,
    ).toBe(false);
    expect(
      run({ check: 'jsonld_has_type', url: PAGE, type: 'Article', requiredProps: [] }, product)
        .passed,
    ).toBe(false);
  });

  it('alt_text_coverage measures images that carry alt text', () => {
    const half = resources({
      pages: {
        [PAGE]: {
          status: 200,
          finalUrl: PAGE,
          html: '<img src="a.png" alt="A"><img src="b.png"><img src="c.png" alt=""><img src="d.png" alt="D">',
        },
      },
    });

    expect(run({ check: 'alt_text_coverage', url: PAGE, minPercent: 100 }).passed).toBe(true);
    expect(run({ check: 'alt_text_coverage', url: PAGE, minPercent: 100 }, half).passed).toBe(
      false,
    );
    expect(run({ check: 'alt_text_coverage', url: PAGE, minPercent: 50 }, half).passed).toBe(true);
  });

  it('https_enabled follows where the page actually ended up', () => {
    const redirected = resources({
      pages: {
        'http://example.com/pricing': {
          status: 200,
          finalUrl: 'https://example.com/pricing',
          html: '',
        },
      },
    });
    const plain = resources({
      pages: {
        'http://example.com/pricing': {
          status: 200,
          finalUrl: 'http://example.com/pricing',
          html: '',
        },
      },
    });

    expect(
      run({ check: 'https_enabled', url: 'http://example.com/pricing' }, redirected).passed,
    ).toBe(true);
    expect(run({ check: 'https_enabled', url: 'http://example.com/pricing' }, plain).passed).toBe(
      false,
    );
  });

  it('http_ok fails on an error status', () => {
    const missing = resources({
      pages: { [PAGE]: { status: 404, finalUrl: PAGE, html: '' } },
    });
    expect(run({ check: 'http_ok', url: PAGE }).passed).toBe(true);
    expect(run({ check: 'http_ok', url: PAGE }, missing).passed).toBe(false);
  });

  it('reports a page it could not fetch rather than passing it', () => {
    const result = run({ check: 'h1_count', url: 'https://example.com/other', eq: 1 });
    expect(result.passed).toBe(false);
    expect(result.detail).toMatch(/could not/i);
  });
});

describe('llms.txt assertions', () => {
  const url = 'https://example.com/llms.txt';
  const good = [
    '# Example',
    '',
    '> A short summary of what this site is.',
    '',
    '## Docs',
    '',
    '- [Getting started](https://example.com/docs/start.md): how to begin',
  ].join('\n');

  it('llms_txt_present needs a real file, not a 404 page', () => {
    expect(
      run({ check: 'llms_txt_present', url }, resources({ llmsTxt: { status: 200, text: good } }))
        .passed,
    ).toBe(true);
    expect(
      run(
        { check: 'llms_txt_present', url },
        resources({ llmsTxt: { status: 404, text: 'Not found' } }),
      ).passed,
    ).toBe(false);
    expect(
      run({ check: 'llms_txt_present', url }, resources({ llmsTxt: { status: 200, text: '   ' } }))
        .passed,
    ).toBe(false);
  });

  it('llms_txt_conformance holds the file to the spec', () => {
    const assertion: Assertion = { check: 'llms_txt_conformance', url, minLevel: 'conformant' };

    expect(run(assertion, resources({ llmsTxt: { status: 200, text: good } })).passed).toBe(true);
    expect(
      run(assertion, resources({ llmsTxt: { status: 200, text: 'just some prose' } })).passed,
    ).toBe(false);
  });
});

describe('sitemap_valid', () => {
  const url = 'https://example.com/sitemap.xml';
  const sitemap = (text: string, status = 200) =>
    resources({ sitemaps: { [url]: { status, text } } });

  it('accepts a urlset or a sitemap index', () => {
    expect(
      run(
        { check: 'sitemap_valid', url },
        sitemap('<?xml version="1.0"?><urlset><url><loc>https://example.com/</loc></url></urlset>'),
      ).passed,
    ).toBe(true);
    expect(
      run(
        { check: 'sitemap_valid', url },
        sitemap(
          '<sitemapindex><sitemap><loc>https://example.com/s1.xml</loc></sitemap></sitemapindex>',
        ),
      ).passed,
    ).toBe(true);
  });

  it('rejects an HTML page served at the sitemap path', () => {
    expect(
      run(
        { check: 'sitemap_valid', url },
        sitemap('<!doctype html><html><body>Not found</body></html>'),
      ).passed,
    ).toBe(false);
  });

  it('rejects a missing sitemap', () => {
    expect(run({ check: 'sitemap_valid', url }, sitemap('', 404)).passed).toBe(false);
  });
});
