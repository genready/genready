import { describe, it, expect } from 'vitest';
import {
  crawlerRefused,
  detectPageErrors,
  formatErrorMessage,
  isPageGone,
} from '../workers/analysis/errorDetection';
import { McpApiError, toolErrorMessage } from '../mcp/apiClient';
import { reportOutcome } from '../utils/reportOutcome';

/**
 * `detectPageErrors` is the only check in the pipeline that can refuse to
 * produce a report at all: a truthy `shouldFail` makes the worker write
 * `status: 'failed'` and return. That makes its false positives the most
 * expensive ones in the product, so these tests are written in two halves:
 *
 *   1. Healthy pages that must never be rejected. Each of these was an
 *      observed false positive.
 *   2. Real error and soft-error pages that must still be caught.
 *
 * The trade the implementation makes is deliberate and belongs here in
 * writing: when a 200 response carries a substantial extracted body, the
 * HTML heuristics stand down. Missing a soft 404 that ships 200+ words of
 * article text costs one bad report; rejecting a healthy page costs the
 * user their report entirely.
 */

// ── Fixtures ────────────────────────────────────────────────────────────────

const BODY_WORDS = 'lorem ipsum dolor sit amet consectetur adipiscing elit sed do eiusmod tempor '
  .repeat(40)
  .trim();
const SUBSTANTIAL_WORDS = BODY_WORDS.split(/\s+/).length; // 480

function page(opts: { title?: string; h1?: string; body?: string }): string {
  const { title = 'A Page', h1 = 'A Page', body = `<p>${BODY_WORDS}</p>` } = opts;
  return `<html><head><title>${title}</title></head><body><h1>${h1}</h1>${body}</body></html>`;
}

/** A page with a real article body: 480 extracted words. */
function substantial(opts: { title?: string; h1?: string; body?: string }) {
  return { html: page(opts), words: SUBSTANTIAL_WORDS, chars: BODY_WORDS.length };
}

/** A page with a little text but not an article: ~16 words. */
function thin(opts: { title?: string; h1?: string; body?: string }) {
  const text =
    'The page you requested is unavailable. Head back to the homepage and try again from there.';
  const html = page({ ...opts, body: opts.body ?? `<p>${text}</p>` });
  return { html, words: text.split(/\s+/).length, chars: text.length };
}

/** A page with essentially nothing extractable. */
function minimal(opts: { title?: string; h1?: string; body?: string }) {
  return { html: page({ ...opts, body: opts.body ?? '<p>Sorry.</p>' }), words: 1, chars: 6 };
}

const run = (
  status: number,
  f: { html: string; words: number; chars: number },
  opts?: Parameters<typeof detectPageErrors>[4],
) => detectPageErrors(status, f.html, f.words, f.chars, opts);

// ── 1. Healthy pages that must never be rejected ────────────────────────────

describe('healthy pages are never rejected', () => {
  it('keeps an article whose H1 advertises a customer count', () => {
    // "500" in an H1 is a stock SaaS homepage pattern, not a server error.
    expect(
      run(200, substantial({ title: 'Our Customers', h1: 'Trusted by 500+ teams' })).shouldFail,
    ).toBe(false);
  });

  it('keeps an article about fixing 404 errors', () => {
    expect(
      run(
        200,
        substantial({ title: 'How to Fix a 404 Error in WordPress', h1: 'Fixing 404 errors' }),
      ).shouldFail,
    ).toBe(false);
  });

  it('keeps an article about 403 errors', () => {
    expect(
      run(200, substantial({ title: '403 Forbidden: Causes and Fixes', h1: 'What causes a 403' }))
        .shouldFail,
    ).toBe(false);
  });

  it('keeps a travel guide to the Forbidden City', () => {
    expect(
      run(200, substantial({ title: 'Forbidden City Travel Guide', h1: 'The Forbidden City' }))
        .shouldFail,
    ).toBe(false);
  });

  it('keeps a ranking of the Fortune 500', () => {
    expect(
      run(
        200,
        substantial({
          title: 'The Fortune 500 Companies Ranked for 2026',
          h1: 'Fortune 500 Companies',
        }),
      ).shouldFail,
    ).toBe(false);
  });

  it('keeps a docs page that has a sign-in widget and describes a sign-in prompt', () => {
    // A login form in the header plus the phrase in the prose is not a login wall.
    expect(
      run(
        200,
        substantial({
          title: 'Enterprise SSO Setup Guide',
          h1: 'Enterprise SSO Setup',
          body:
            `<header><form action="/account/login"><input type="password" name="p"></form></header>` +
            `<p>${BODY_WORDS}</p><p>Users will see a prompt that says sign in to continue.</p>`,
        }),
      ).shouldFail,
    ).toBe(false);
  });

  it('keeps a short reference page that uses the phrase "does not exist" literally', () => {
    const text =
      'If the configuration file does not exist, the CLI creates one with defaults on first run in your project root.';
    expect(
      run(200, {
        html: page({ title: 'Config file', h1: 'Config file', body: `<p>${text}</p>` }),
        words: text.split(/\s+/).length,
        chars: text.length,
      }).shouldFail,
    ).toBe(false);
  });

  it('keeps a support article titled around access being denied', () => {
    expect(
      run(
        200,
        substantial({
          title: 'Why Access Denied Appears and How to Resolve It',
          h1: 'Troubleshooting access denied',
        }),
      ).shouldFail,
    ).toBe(false);
  });

  it('keeps a help article about signing in', () => {
    expect(
      run(
        200,
        substantial({
          title: 'How to Sign In to Your Account',
          h1: 'Signing in',
          body: `<form action="/login"><input type="password" name="p"></form><p>${BODY_WORDS}</p>`,
        }),
      ).shouldFail,
    ).toBe(false);
  });

  it('keeps a status-code reference table', () => {
    expect(
      run(
        200,
        substantial({
          title: 'HTTP Status Codes Explained: 404, 403, 500 and More',
          h1: 'HTTP status codes',
        }),
      ).shouldFail,
    ).toBe(false);
  });
});

// ── 2. Real errors must still be caught ─────────────────────────────────────

describe('HTTP status is authoritative', () => {
  it.each([
    [404, 'This page was not found.'],
    [403, 'Access to this page is forbidden.'],
    [402, 'This site charges AI crawlers to read this page (HTTP 402 Payment Required).'],
    [401, 'This page requires authentication to view.'],
    [410, 'This page has been removed.'],
    [500, 'The website returned a server error.'],
    [502, 'The website returned a server error.'],
    [503, 'The website returned a server error.'],
  ])('rejects a %i response even when the body looks like a real page', (status, message) => {
    const r = run(status, substantial({ title: 'A Real Article', h1: 'A Real Article' }));
    expect(r.shouldFail).toBe(true);
    expect(r.errorMessage).toBe(message);
  });

  it('accepts a 200 with a real body', () => {
    expect(run(200, substantial({})).shouldFail).toBe(false);
  });
});

describe('soft errors on a 200 response are still caught', () => {
  it('rejects a thin page whose title is only an error phrase', () => {
    expect(run(200, thin({ title: '404 Not Found', h1: 'Not Found' })).shouldFail).toBe(true);
  });

  it('rejects a thin page titled "Page Not Found | Acme"', () => {
    const r = run(200, thin({ title: 'Page Not Found | Acme', h1: 'Page not found' }));
    expect(r.shouldFail).toBe(true);
    expect(r.errorMessage).toBe('This page was not found.');
  });

  it('rejects a thin page whose H1 is a bare status number', () => {
    expect(run(200, thin({ title: 'Acme', h1: '404' })).shouldFail).toBe(true);
  });

  it('keeps a reference page documenting a status code, H1 and all', () => {
    // MDN's page for HTTP 404 is titled "404 Not Found - HTTP | MDN" and its
    // H1 is exactly "404 Not Found", over 378 words of documentation. Every
    // status-code reference on the web looks like this. The cost of the rule
    // that protects them is that a CMS 404 page padded past 200 extracted
    // words gets scored as a real page instead of rejected, which is the
    // cheaper mistake by a wide margin.
    const r = run(200, substantial({ title: '404 Not Found - HTTP | MDN', h1: '404 Not Found' }));
    expect(r.shouldFail).toBe(false);
  });

  it('keeps a reference page documenting a 500 status', () => {
    expect(
      run(
        200,
        substantial({
          title: '500 Internal Server Error - HTTP | MDN',
          h1: '500 Internal Server Error',
        }),
      ).shouldFail,
    ).toBe(false);
  });

  it('rejects a thin page that says the page is gone in the body', () => {
    const text = 'The page you are looking for is gone.';
    expect(
      run(200, {
        html: page({ title: 'Acme', h1: 'Acme', body: `<p>${text}</p>` }),
        words: text.split(/\s+/).length,
        chars: text.length,
      }).shouldFail,
    ).toBe(true);
  });

  it('rejects a dedicated login page', () => {
    const r = run(200, {
      html: page({
        title: 'Sign in',
        h1: 'Sign in',
        body: '<form action="/session"><input type="password" name="p"></form><p>Please sign in.</p>',
      }),
      words: 5,
      chars: 26,
    });
    expect(r.shouldFail).toBe(true);
    expect(r.errorMessage).toBe('This page requires authentication to view.');
  });

  it('rejects a bot-protection interstitial', () => {
    const r = run(
      200,
      minimal({
        title: 'Just a moment...',
        body: '<p>Please complete the captcha to continue.</p>',
      }),
    );
    expect(r.shouldFail).toBe(true);
    expect(r.errorMessage).toContain('bot protection');
  });

  it('rejects an empty SPA shell', () => {
    const r = run(200, {
      html: '<html><head><title>App</title></head><body><div id="root"></div><script src="/bundle.js"></script></body></html>',
      words: 0,
      chars: 0,
    });
    expect(r.shouldFail).toBe(true);
    expect(r.errorMessage).toContain('JavaScript');
  });

  it('rejects a page with no readable content at all', () => {
    const r = run(200, {
      html: '<html><body><img src="/a.png"></body></html>',
      words: 0,
      chars: 0,
    });
    expect(r.shouldFail).toBe(true);
  });
});

// ── 3. Response headers and the redirect chain ──────────────────────────────

describe('the redirect destination is used as page status', () => {
  it('rejects a page that redirected to an error route', () => {
    const r = run(200, thin({ title: 'Acme', h1: 'Acme' }), {
      requestedUrl: 'https://example.com/my-article',
      finalUrl: 'https://example.com/404',
    });
    expect(r.shouldFail).toBe(true);
    expect(r.errorMessage).toBe('This page was not found.');
  });

  it('rejects a redirect to an error route even when the landing page has a full body', () => {
    // The redirect is server-stated fact, so it outranks the body heuristics.
    const r = run(200, substantial({ title: 'Acme', h1: 'Acme' }), {
      requestedUrl: 'https://example.com/my-article',
      finalUrl: 'https://example.com/page-not-found',
    });
    expect(r.shouldFail).toBe(true);
  });

  it('accepts an ordinary redirect that only normalises the URL', () => {
    expect(
      run(200, substantial({}), {
        requestedUrl: 'http://example.com/my-article',
        finalUrl: 'https://www.example.com/my-article/',
      }).shouldFail,
    ).toBe(false);
  });

  it('accepts a redirect to a different real article', () => {
    expect(
      run(200, substantial({}), {
        requestedUrl: 'https://example.com/old-slug',
        finalUrl: 'https://example.com/new-slug',
      }).shouldFail,
    ).toBe(false);
  });

  it('does not reject a page that merely lives at an error-shaped path the user asked for', () => {
    // Analysing your own /404 page on purpose: no redirect happened, and the
    // page has a real body, so there is nothing to report.
    expect(
      run(200, substantial({ title: 'Our 404 page', h1: 'Our 404 page' }), {
        requestedUrl: 'https://example.com/404',
        finalUrl: 'https://example.com/404',
      }).shouldFail,
    ).toBe(false);
  });

  it('tolerates an unparseable URL pair', () => {
    expect(
      run(200, substantial({}), { requestedUrl: 'not a url', finalUrl: '::::' }).shouldFail,
    ).toBe(false);
  });
});

describe('X-Robots-Tag corroborates but never triggers on its own', () => {
  it('does not reject a healthy page that is deliberately noindexed', () => {
    expect(
      run(200, substantial({ title: 'Internal Style Guide' }), {
        headers: new Headers({ 'x-robots-tag': 'noindex' }),
      }).shouldFail,
    ).toBe(false);
  });

  it('rejects a thin, noindexed page that also reads as an error page', () => {
    expect(
      run(200, thin({ title: 'Acme', h1: 'Oops' }), {
        headers: new Headers({ 'x-robots-tag': 'noindex' }),
      }).shouldFail,
    ).toBe(true);
  });

  it('accepts a plain-object headers bag', () => {
    expect(run(200, substantial({}), { headers: { 'x-robots-tag': 'noindex' } }).shouldFail).toBe(
      false,
    );
  });
});

// ── 4. Backward compatibility ───────────────────────────────────────────────

describe('the options argument is optional', () => {
  it('behaves the same when called with four arguments', () => {
    expect(detectPageErrors(404, page({}), 480, 500).shouldFail).toBe(true);
    expect(detectPageErrors(200, page({}), 480, 500).shouldFail).toBe(false);
  });

  it('always returns details alongside a failure', () => {
    expect(detectPageErrors(404, page({}), 0, 0).errorDetails.length).toBeGreaterThan(0);
  });

  it('returns no message when the page is fine', () => {
    const r = detectPageErrors(200, page({}), 480, 500);
    expect(r.errorMessage).toBe('');
    expect(r.errorDetails).toEqual([]);
  });
});

// Security audit run-3 follow-up: the HTML parser is quadratic in nesting
// depth, so a page nested deeper than 1,000 levels fails with a clear reason.
describe('deeply nested pages', () => {
  it('fails a page nested deeper than 1,000 levels', () => {
    const html = `<html><body>${'<div>'.repeat(1_001)}<p>${'word '.repeat(400)}</p></body></html>`;
    const result = detectPageErrors(200, html, 400, 2_000);
    expect(result.shouldFail).toBe(true);
    expect(result.errorMessage).toMatch(/1,000 levels/);
  });
});

// A report built on the first part of a page would miss headings, links and
// text without a word about it.
describe('pages with too much markup', () => {
  const list = (count: number) => page({ body: `<p>${BODY_WORDS}</p>${'<p>a</p>'.repeat(count)}` });

  // More than one limit gives this message, so it must not name one of them as the reason.
  // Big pages, and the coverage run on a slow computer needs 10 times longer.
  it.each([
    ['elements', list(150_000)],
    [
      'attributes',
      page({
        body: `<div ${Array.from({ length: 700_000 }, (_, i) => `a${i}`).join(' ')}>x</div>`,
      }),
    ],
    ['comments', page({ body: 'a<!---->'.repeat(400_000) })],
    ['tags that stay open', page({ body: '<span>'.repeat(900) + '</x>'.repeat(1_100_000) })],
  ])(
    'fails a page with more than we read, and says so: %s',
    (_, html) => {
      const { shouldFail, errorMessage, errorDetails } = detectPageErrors(200, html, 480, 3_000);
      expect(shouldFail).toBe(true);
      expect(errorMessage).toBe('This page has too much markup, so we cannot analyze it.');
      expect(errorDetails?.[0]).toBe(
        'We read elements, attributes and comments only up to a limit. Most pages have fewer than 4,000 elements and stay far below it',
      );
    },
    60_000,
  );

  it('accepts a page with 20,000 elements, each with a class, an id and a text', () => {
    const cards = Array.from(
      { length: 20_000 },
      (_, i) => `<div class="card card-wide grid-item" id="item-${i}">Some words</div>`,
    );
    const result = detectPageErrors(200, page({ body: cards.join('') }), 480, 3_000);
    expect(result.shouldFail).toBe(false);
  });
});

describe('a site that refused our crawler', () => {
  const url = 'https://example.com/page';
  const verdict = (input: Partial<Parameters<typeof crawlerRefused>[0]> = {}) =>
    crawlerRefused({ status: 403, requestedUrl: url, finalUrl: url, isSignedIn: true, ...input });
  const sentence = (input?: Parameters<typeof verdict>[0]) => verdict(input).errorMessage;
  const REFUSED = 'refused our crawler, GenReadyBot, with HTTP 403 (forbidden)';

  it('says what happened and what the owner can do', () => {
    expect(sentence()).toBe(
      `example.com ${REFUSED}, so we did not read the page. If this is your site, add it to your sites, then scan again.`,
    );
    // Only a text with this list is shown to people who are not the owner (report-failed.tsx).
    expect(verdict().errorDetails).toEqual([
      'For a site in your sites, a scan asks once more with the name of a desktop browser. You get the full report if the site sends the page.',
    ]);
  });

  it('tells a visitor to sign in first', () => {
    expect(sentence({ isSignedIn: false })).toContain(
      'If this is your site, sign in or create a free account, add it to your sites, then scan again.',
    );
  });

  it.each([
    [401, 'HTTP 401 (sign-in required)'],
    [402, 'HTTP 402 (payment required)'],
    [403, 'HTTP 403 (forbidden)'],
  ])('names the answer %i', (status, name) => {
    expect(sentence({ status })).toContain(`with ${name}, so we did not read the page.`);
  });

  it('names the site that a redirect ends on', () => {
    expect(sentence({ finalUrl: 'https://shop.test/de' })).toBe(
      `The page redirects to shop.test, which ${REFUSED}, so we did not read it. If shop.test is your site, add it to your sites, then scan the final address.`,
    );
    expect(sentence({ finalUrl: 'https://www.example.com/page' })).not.toContain('redirects');
  });

  it('does not say "add it" for a final site that is added already', () => {
    expect(sentence({ finalUrl: 'https://shop.test/de', isFinalAdded: true })).toBe(
      `The page redirects to shop.test, which ${REFUSED}, so we did not read it. If shop.test is in your sites, scan the final address.`,
    );
  });

  it('names the other site that only a browser is sent to', () => {
    expect(sentence({ browserSentTo: 'https://other.test/x' })).toBe(
      `example.com ${REFUSED}, and sends a browser on to other.test, so we made no report. If other.test is your site too, make sure that it is in your sites, then scan again.`,
    );
  });

  it('does not say "add it" when we could not read the sites of the user', () => {
    const next = 'We could not check your sites, so scan again in a few minutes.';
    expect(sentence({ areSitesUnknown: true })).toBe(
      `example.com ${REFUSED}, so we did not read the page. ${next}`,
    );
    expect(sentence({ areSitesUnknown: true, finalUrl: 'https://shop.test/de' })).toBe(
      `The page redirects to shop.test, which ${REFUSED}, so we did not read it. ${next}`,
    );
  });

  it('keeps the advice in the first paragraph, and MCP does not cut it', () => {
    const long = `${'a'.repeat(60)}.example.co.uk`;
    const cases = [
      { requestedUrl: `https://${long}/`, finalUrl: `https://${long}/` },
      { finalUrl: `https://${long}/` },
      { finalUrl: `https://${long}/`, browserSentTo: `https://b${long}/` },
    ];
    for (const input of cases) {
      const { errorMessage, errorDetails } = verdict({ status: 401, ...input });
      const { message } = reportOutcome({
        status: 'failed',
        errorMessage: formatErrorMessage(errorMessage, errorDetails),
      }) as { message: string };
      expect(message).toBe(errorMessage);
      expect(toolErrorMessage(new McpApiError(422, message))).toContain(message);
    }
  });

  it('claims nothing that nobody checked, and gives no advice to open a firewall', () => {
    for (const isSignedIn of [true, false]) {
      expect(sentence({ isSignedIn })).not.toMatch(/served|allow|firewall|turn off|switch off/i);
    }
  });

  it('does not say that the page is gone, so the open problems of the page stay open', () => {
    expect(isPageGone(sentence())).toBe(false);
  });
});
