import { describe, it, expect } from 'vitest';
import * as cheerio from 'cheerio';
import {
  detectPaywall,
  analyzeAiDirectives,
  evaluateBlockedAiBots,
} from '../services/crawlabilityAnalysis';

/**
 * Unit tests for the three crawlability signals that feed a score *gate*
 * rather than a deduction. A gate replaces the crawlability score outright
 * (fatal caps it at 10, severe at 30), and crawlability is half the total
 * score, so a false positive here is worth up to 45 points of total score.
 *
 * Each "must not fire" case below was an observed false positive.
 */

const $$ = (html: string) => cheerio.load(html);

/** Enough readable body copy that nothing can be said to have been withheld. */
const ARTICLE_PROSE = '<p>Crawlers read the served HTML and nothing more than that.</p>'.repeat(40);

// ── Paywall detection ───────────────────────────────────────────────────────

describe('paywall detection does not fire on healthy pages', () => {
  it('ignores a class that marks the paywall as switched off', () => {
    const $ = $$(
      '<body><article class="article paywall-disabled"><p>Full text.</p></article></body>',
    );
    expect(detectPaywall($).detected).toBe(false);
  });

  it('ignores a "no-paywall" class', () => {
    const $ = $$(
      '<body><div class="no-paywall"><h1>Free forever</h1><p>All of it.</p></div></body>',
    );
    expect(detectPaywall($).detected).toBe(false);
  });

  it('ignores a "paywall-free" class', () => {
    const $ = $$('<body><div class="paywall-free"><p>Read on.</p></div></body>');
    expect(detectPaywall($).detected).toBe(false);
  });

  it('ignores a hidden paywall container that was never activated', () => {
    const $ = $$(
      '<body><div class="paywall" hidden></div><article><p>The whole article is here.</p></article></body>',
    );
    expect(detectPaywall($).detected).toBe(false);
  });

  it('ignores a "Members Only" link in the navigation', () => {
    const $ = $$(
      '<body><nav><a href="/members">Members Only</a></nav><article><p>Public article, fully readable.</p></article></body>',
    );
    expect(detectPaywall($).detected).toBe(false);
  });

  it('ignores a subscribe prompt in the footer', () => {
    const $ = $$(
      '<body><article><p>The article.</p></article><footer><p>Subscribe to continue getting our newsletter.</p></footer></body>',
    );
    expect(detectPaywall($).detected).toBe(false);
  });

  it('ignores an article that quotes paywall copy while explaining paywalls', () => {
    // The production false positive was a full-length blog post, so the
    // fixture is one: the phrase is a quotation inside real content, not a
    // notice standing in for content that was withheld.
    const $ = $$(
      '<body><article><h1>How paywalls hurt AI citation</h1>' +
        `<p>If a page says "subscribe to continue", crawlers stop reading right there.</p>${ARTICLE_PROSE}` +
        '</article></body>',
    );
    expect(detectPaywall($).detected).toBe(false);
  });

  it('ignores a CMS body class derived from the page slug', () => {
    // Found live: Wikipedia's own article *about* paywalls. MediaWiki writes
    // the page name into the body class list, so the article describing
    // paywalls looked like a page enforcing one.
    const $ = $$(
      '<html class="client-js"><body class="mediawiki ltr ns-0 page-Paywall rootpage-Paywall skin-vector-2022">' +
        `<article><h1>Paywall</h1>${ARTICLE_PROSE}</article></body></html>`,
    );
    expect(detectPaywall($).detected).toBe(false);
  });

  it('ignores a table-of-contents id derived from a section heading', () => {
    // Also found live, on the same page: the TOC entry for the "Cookie
    // paywall" section produced id="toc-Cookie_paywall". Markup naming alone
    // is unwinnable, which is why the check asks whether content is missing.
    const $ = $$(
      '<body><nav id="toc"><li id="toc-Cookie_paywall"><a href="#c">Cookie paywall</a></li></nav>' +
        `<article><h1>Paywall</h1>${ARTICLE_PROSE}</article></body>`,
    );
    expect(detectPaywall($).detected).toBe(false);
  });

  it('ignores a WordPress post class naming a paywall category', () => {
    const $ = $$(
      '<body><article class="post-42 type-post status-publish category-paywall">' +
        `${ARTICLE_PROSE}</article></body>`,
    );
    expect(detectPaywall($).detected).toBe(false);
  });

  it('ignores a real paywall class on a page that is fully readable anyway', () => {
    // The rule is about the content, not the class list: whatever this div is
    // called, the reader has the whole article.
    const $ = $$(`<body><div class="paywall-overlay"><p>Subscribe.</p></div>
      <article>${ARTICLE_PROSE}</article></body>`);
    expect(detectPaywall($).detected).toBe(false);
  });

  it('ignores schema that explicitly says the content IS free', () => {
    const $ = $$(
      '<body><script type="application/ld+json">{"@type":"Article","isAccessibleForFree":true}</script>' +
        '<p>Free article.</p></body>',
    );
    expect(detectPaywall($).detected).toBe(false);
  });
});

describe('paywall detection still catches real paywalls', () => {
  it('still flags a page where the withholding notice IS the content', () => {
    const $ = $$(
      '<body><p>Article start...</p><p>Subscribe to continue reading this article.</p></body>',
    );
    expect(detectPaywall($).detected).toBe(true);
  });

  it('detects schema declaring the content is not free', () => {
    const $ = $$(
      '<body><script type="application/ld+json">{"@type":"NewsArticle","isAccessibleForFree":false}</script></body>',
    );
    const r = detectPaywall($);
    expect(r.detected).toBe(true);
    expect(r.status).toBe('Fail');
  });

  it('detects isAccessibleForFree inside an @graph', () => {
    const $ = $$(
      '<body><script type="application/ld+json">{"@graph":[{"@type":"WebSite"},{"@type":"NewsArticle","isAccessibleForFree":false}]}</script></body>',
    );
    expect(detectPaywall($).detected).toBe(true);
  });

  it('detects isAccessibleForFree nested below the top level', () => {
    const $ = $$(
      '<body><script type="application/ld+json">{"@type":"WebPage","mainEntity":{"@type":"Article","isAccessibleForFree":false}}</script></body>',
    );
    expect(detectPaywall($).detected).toBe(true);
  });

  it('detects a live paywall overlay with truncation copy', () => {
    const $ = $$(
      '<body><article><p>The first two paragraphs.</p></article>' +
        '<div class="paywall-overlay"><p>Subscribe to continue reading.</p></div></body>',
    );
    expect(detectPaywall($).detected).toBe(true);
  });

  it('detects a regwall container with a sign-in prompt', () => {
    const $ = $$(
      '<body><div id="regwall"><p>Sign in to read the rest of this story.</p></div></body>',
    );
    expect(detectPaywall($).detected).toBe(true);
  });

  it('is not thrown off by an unrelated utility class beside the paywall class', () => {
    // Negation is per token: a `no-js` sibling must not cancel `paywall-overlay`.
    const $ = $$(
      '<body><div class="paywall-overlay no-js u-hidden-print"><p>Subscribe.</p></div></body>',
    );
    expect(detectPaywall($).detected).toBe(true);
  });

  it('reports which signals fired', () => {
    const $ = $$(
      '<body><div class="paywall"><p>Subscribe to read the full article.</p></div></body>',
    );
    expect(detectPaywall($).signals.length).toBeGreaterThan(0);
  });
});

// ── AI meta directives ──────────────────────────────────────────────────────

describe('X-Robots-Tag scoping', () => {
  it('does not apply a googlebot-scoped noindex to the whole page', () => {
    // The directive names one crawler. It says nothing about GPTBot,
    // ClaudeBot or PerplexityBot, so it must not gate the page.
    const d = analyzeAiDirectives($$('<body><p>Hi</p></body>'), {
      'x-robots-tag': 'googlebot: noindex',
    });
    expect(d.noindex).toBe(false);
  });

  it('does not read unavailable_after as a bot scope', () => {
    const d = analyzeAiDirectives($$('<body></body>'), {
      'x-robots-tag': 'unavailable_after: 25 Jun 2026 15:00:00 PST',
    });
    expect(d.noindex).toBe(false);
    expect(d.noai).toBe(false);
  });

  it('does not read max-snippet or max-image-preview as a bot scope', () => {
    const d = analyzeAiDirectives($$('<body></body>'), {
      'x-robots-tag': 'max-snippet:-1, max-image-preview:large, max-video-preview:-1',
    });
    expect(d.noindex).toBe(false);
  });

  it('applies an unscoped noindex', () => {
    expect(analyzeAiDirectives($$('<body></body>'), { 'x-robots-tag': 'noindex' }).noindex).toBe(
      true,
    );
  });

  it('applies an unscoped noindex among other directives', () => {
    expect(
      analyzeAiDirectives($$('<body></body>'), { 'x-robots-tag': 'noarchive, noindex, nofollow' })
        .noindex,
    ).toBe(true);
  });

  it('applies a noindex scoped to an AI crawler', () => {
    // This one genuinely does block an AI crawler, so it must still count.
    expect(
      analyzeAiDirectives($$('<body></body>'), { 'x-robots-tag': 'GPTBot: noindex' }).noindex,
    ).toBe(true);
  });

  it('reads the rules after a scope as scoped, as Google documents', () => {
    // Google: "X-Robots-Tag: otherbot: noindex, nofollow" applies both rules to otherbot.
    const d = analyzeAiDirectives($$('<body></body>'), {
      'x-robots-tag': 'googlebot: nosnippet, noindex',
    });
    expect(d.noindex).toBe(false);
  });

  it('reads noai and noimageai', () => {
    const d = analyzeAiDirectives($$('<body></body>'), { 'x-robots-tag': 'noai, noimageai' });
    expect(d.noai).toBe(true);
    expect(d.noimageai).toBe(true);
  });

  it('accepts a Headers instance', () => {
    const d = analyzeAiDirectives(
      $$('<body></body>'),
      new Headers({ 'x-robots-tag': 'googlebot: noindex' }),
    );
    expect(d.noindex).toBe(false);
  });

  it('records the raw header either way', () => {
    const d = analyzeAiDirectives($$('<body></body>'), { 'x-robots-tag': 'googlebot: noindex' });
    expect(d.raw.join(' ')).toContain('googlebot: noindex');
  });
});

describe('robots meta tag scoping', () => {
  it('applies a global robots noindex', () => {
    const d = analyzeAiDirectives($$('<head><meta name="robots" content="noindex"></head>'));
    expect(d.noindex).toBe(true);
  });

  it('does not apply a googlebot-scoped meta noindex', () => {
    const d = analyzeAiDirectives($$('<head><meta name="googlebot" content="noindex"></head>'));
    expect(d.noindex).toBe(false);
  });

  it('applies a meta noindex scoped to an AI crawler', () => {
    const d = analyzeAiDirectives($$('<head><meta name="GPTBot" content="noindex"></head>'));
    expect(d.noindex).toBe(true);
  });

  it('does not confuse noimageai with noai', () => {
    const d = analyzeAiDirectives($$('<head><meta name="robots" content="noimageai"></head>'));
    expect(d.noimageai).toBe(true);
    expect(d.noai).toBe(false);
  });

  it('returns all-false for a page with no directives', () => {
    const d = analyzeAiDirectives($$('<head></head>'));
    expect(d).toMatchObject({ noai: false, noimageai: false, noindex: false });
  });
});

// ── robots.txt evaluated at the analysed path ───────────────────────────────

describe('robots.txt is evaluated against the page being analysed', () => {
  const ALLOWLIST = ['User-agent: *', 'Disallow: /', 'Allow: /blog/', 'Allow: /docs/'].join('\n');

  it('reports no blocks for a path the allowlist explicitly permits', async () => {
    const r = await evaluateBlockedAiBots(ALLOWLIST, '/blog/my-post');
    expect(r.blockedAgents).toEqual([]);
    expect(r.genericBlocked).toBe(false);
  });

  it('still reports the site root as blocked under the same rules', async () => {
    const r = await evaluateBlockedAiBots(ALLOWLIST, '/');
    expect(r.blockedAgents.length).toBeGreaterThan(0);
    expect(r.genericBlocked).toBe(true);
  });

  it('reports a blocked path as blocked', async () => {
    expect((await evaluateBlockedAiBots(ALLOWLIST, '/internal/secret')).genericBlocked).toBe(true);
  });

  it('catches a bot blocked from this section, which a root-only check missed', async () => {
    const robots = 'User-agent: GPTBot\nDisallow: /blog/\n';
    expect((await evaluateBlockedAiBots(robots, '/blog/my-post')).blockedAgents).toContain(
      'GPTBot',
    );
    expect((await evaluateBlockedAiBots(robots, '/')).blockedAgents).toEqual([]);
  });

  it('treats an open robots.txt as open everywhere', async () => {
    const robots = 'User-agent: *\nAllow: /\n';
    expect((await evaluateBlockedAiBots(robots, '/anything/at/all')).blockedAgents).toEqual([]);
  });

  it('defaults to the root when given an empty path', async () => {
    expect((await evaluateBlockedAiBots('User-agent: *\nDisallow: /\n', '')).genericBlocked).toBe(
      true,
    );
  });
});

describe('isAccessibleForFree is a paywall only on content', () => {
  const page = (node: object) =>
    cheerio.load(
      `<html><body><script type="application/ld+json">${JSON.stringify(node)}</script><p>${'word '.repeat(50)}</p></body></html>`,
    );

  it('does not read a ticketed Event as a paywalled page', () => {
    const $ = page({
      '@context': 'https://schema.org',
      '@type': 'Event',
      name: 'Conf',
      isAccessibleForFree: false,
    });
    expect(detectPaywall($).detected).toBe(false);
  });

  it('still reads a paywalled Article as a paywall', () => {
    const $ = page({
      '@context': 'https://schema.org',
      '@type': 'NewsArticle',
      headline: 'H',
      isAccessibleForFree: false,
    });
    expect(detectPaywall($).detected).toBe(true);
  });
});

describe('a user-agent scope covers the rules after it', () => {
  it('keeps "bingbot: noarchive, noindex" scoped to Bingbot', () => {
    const $ = cheerio.load('<html></html>');
    expect(analyzeAiDirectives($, { 'x-robots-tag': 'bingbot: noarchive, noindex' }).noindex).toBe(
      false,
    );
  });

  it('still applies a scope that names an AI crawler to every rule after it', () => {
    const $ = cheerio.load('<html></html>');
    expect(analyzeAiDirectives($, { 'x-robots-tag': 'GPTBot: noarchive, noindex' }).noindex).toBe(
      true,
    );
  });
});
