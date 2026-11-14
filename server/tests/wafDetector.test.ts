import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../utils/fetchWithTimeout', () => ({ fetchWithTimeout: vi.fn() }));
vi.mock('../utils/hostCache', () => ({
  hostCache: { get: vi.fn().mockReturnValue(null), set: vi.fn() },
}));

import { fetchWithTimeout } from '../utils/fetchWithTimeout';
import { detectWafBlocking } from '../services/wafDetector';

/**
 * The WAF probe fetches the page again under three AI-bot user agents and
 * compares. A "Fail" verdict caps the page's crawlability score at 10 — the
 * harshest gate in the product — so the bar for declaring a site blocked has
 * to be evidence that the site actually turned the bot away.
 *
 * The false positive this guards against: a 200 OK response carrying the real
 * page, which happens to embed or mention a CAPTCHA. A contact form with a
 * reCAPTCHA widget is not a bot wall.
 */

const mocked = vi.mocked(fetchWithTimeout);

/** The page a healthy site serves: long, and the same for every user agent. */
const REAL_PAGE = `<html><head><title>Contact us</title></head><body>${'<p>Get in touch with our team about anything at all.</p>'.repeat(60)}</body></html>`;

const reply = (status: number, body: string) =>
  ({
    status,
    ok: status < 400,
    text: async () => body,
    // The probe body is read from the stream with a byte cap (readBoundedBody).
    // One reply object serves several bot requests, so give each a fresh stream.
    get body() {
      return new Response(body).body;
    },
    headers: new Headers(),
  }) as any;

beforeEach(() => {
  vi.clearAllMocks();
});

describe('a 200 response carrying the real page is not blocking', () => {
  it('does not flag a contact page that embeds a reCAPTCHA widget', async () => {
    const withWidget = REAL_PAGE.replace(
      '</body>',
      '<form><div class="g-recaptcha" data-sitekey="x"></div></form>' +
        '<script src="https://www.google.com/recaptcha/api.js"></script></body>',
    );
    mocked.mockResolvedValue(reply(200, withWidget));

    const r = await detectWafBlocking('https://example.com/contact', 200, {
      normalHtmlLength: REAL_PAGE.length,
    });
    expect(r.status).toBe('Pass');
    expect(r.blockedUserAgents).toEqual([]);
  });

  it('does not flag a privacy policy that names reCAPTCHA', async () => {
    mocked.mockResolvedValue(
      reply(
        200,
        REAL_PAGE.replace('</body>', '<p>We use Google reCAPTCHA to prevent spam.</p></body>'),
      ),
    );
    const r = await detectWafBlocking('https://example.com/privacy', 200, {
      normalHtmlLength: REAL_PAGE.length,
    });
    expect(r.status).toBe('Pass');
  });

  it('does not flag an article about bot detection', async () => {
    mocked.mockResolvedValue(
      reply(
        200,
        REAL_PAGE.replace(
          '<title>Contact us</title>',
          '<title>Bot detected: how WAFs see AI crawlers</title>',
        ),
      ),
    );
    const r = await detectWafBlocking('https://example.com/blog/bots', 200, {
      normalHtmlLength: REAL_PAGE.length,
    });
    expect(r.status).toBe('Pass');
  });

  it('does not flag a plain page when no baseline length was supplied', async () => {
    mocked.mockResolvedValue(reply(200, REAL_PAGE));
    const r = await detectWafBlocking('https://example.com/', 200);
    expect(r.status).toBe('Pass');
  });
});

describe('real bot walls are still caught', () => {
  it('flags an explicit 403 for every bot', async () => {
    mocked.mockResolvedValue(reply(403, 'Forbidden'));
    const r = await detectWafBlocking('https://example.com/', 200, {
      normalHtmlLength: REAL_PAGE.length,
    });
    expect(r.status).toBe('Fail');
    expect(r.blockedUserAgents.length).toBe(3);
  });

  it('flags a 402 pay-per-crawl response, the status Cloudflare returns to unpaid AI bots', async () => {
    mocked.mockResolvedValue(reply(402, 'Payment required'));
    const r = await detectWafBlocking('https://example.com/', 200, {
      normalHtmlLength: REAL_PAGE.length,
    });
    expect(r.status).toBe('Fail');
    expect(r.blockedUserAgents.length).toBe(3);
  });

  it('flags a 429 rate-limit response', async () => {
    mocked.mockResolvedValue(reply(429, 'Too many requests'));
    const r = await detectWafBlocking('https://example.com/', 200, {
      normalHtmlLength: REAL_PAGE.length,
    });
    expect(r.status).toBe('Fail');
  });

  it('flags a Cloudflare interstitial served with a 200', async () => {
    const challenge =
      '<html><head><title>Just a moment...</title></head><body><div id="cf-challenge-running">Checking your browser before accessing example.com</div></body></html>';
    mocked.mockResolvedValue(reply(200, challenge));
    const r = await detectWafBlocking('https://example.com/', 200, {
      normalHtmlLength: REAL_PAGE.length,
    });
    expect(r.status).toBe('Fail');
  });

  it('flags a short "verify you are human" interstitial', async () => {
    mocked.mockResolvedValue(
      reply(200, '<html><body><h1>Verify you are human</h1><p>Please wait.</p></body></html>'),
    );
    const r = await detectWafBlocking('https://example.com/', 200, {
      normalHtmlLength: REAL_PAGE.length,
    });
    expect(r.status).toBe('Fail');
  });

  it('flags a tiny captcha page that replaced a long real page', async () => {
    // Same word, wildly different page: this is a substitution, not a widget.
    mocked.mockResolvedValue(
      reply(
        200,
        '<html><body><div class="captcha">Please complete the captcha.</div></body></html>',
      ),
    );
    const r = await detectWafBlocking('https://example.com/', 200, {
      normalHtmlLength: REAL_PAGE.length,
    });
    expect(r.status).toBe('Fail');
  });

  it('warns rather than fails when only some bots are turned away', async () => {
    let call = 0;
    mocked.mockImplementation(async () =>
      ++call === 1 ? reply(403, 'no') : reply(200, REAL_PAGE),
    );
    const r = await detectWafBlocking('https://example.com/', 200, {
      normalHtmlLength: REAL_PAGE.length,
    });
    expect(r.status).toBe('Warn');
    expect(r.blockedUserAgents.length).toBe(1);
  });
});
