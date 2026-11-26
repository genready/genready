import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('../utils/fetchWithTimeout', () => ({ fetchWithTimeout: vi.fn() }));
vi.mock('../utils/hostCache', () => ({
  hostCache: { get: vi.fn().mockReturnValue(null), set: vi.fn() },
}));

import { fetchWithTimeout } from '../utils/fetchWithTimeout';
import { detectWafBlocking as detectWafBlockingNow } from '../services/wafDetector';
import { hostCache } from '../utils/hostCache';

/**
 * The probe fetches the page again under three AI crawler names and compares.
 * It sends those names from our own server, so a refusal is a warning and
 * never a verdict (see the second describe block). What it must still get
 * right is which answers count as a refusal at all.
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

// The detector waits 750 ms before it tries a probe again. Fake timers skip
// that wait: these tests used to spend about 5 s sleeping.
const detectWafBlocking = async (...args: Parameters<typeof detectWafBlockingNow>) => {
  const result = detectWafBlockingNow(...args);
  await vi.runAllTimersAsync();
  return result;
};

afterEach(() => {
  vi.useRealTimers();
});

beforeEach(() => {
  vi.useFakeTimers();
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

describe('a refused crawler name is a warning, not a verdict', () => {
  // We send a crawler's name from our own server. Hosts such as WordPress.com
  // challenge exactly that, to stop impostors, while the real crawler gets
  // through. So a refusal here cannot prove a block, and it must not cap the
  // score: stratechery.com and jack-clark.net were scored 10 on it.
  it('warns, and does not fail, when every name gets a 403', async () => {
    mocked.mockResolvedValue(reply(403, 'Forbidden'));
    const r = await detectWafBlocking('https://example.com/', 200, {
      normalHtmlLength: REAL_PAGE.length,
    });
    expect(r.status).toBe('Warn');
    expect(r.blockedUserAgents).toEqual(['OAI-SearchBot', 'ChatGPT-User', 'PerplexityBot']);
    expect(r.verified).toBe(false);
  });

  it('says in the message that the real crawler may still get through', async () => {
    mocked.mockResolvedValue(reply(403, 'Forbidden'));
    const r = await detectWafBlocking('https://example.com/', 200);
    expect(r.message).toMatch(/from our server/);
    expect(r.message).toMatch(/real crawler may still/);
  });

  it('counts a 402 pay-per-crawl answer as a refusal', async () => {
    mocked.mockResolvedValue(reply(402, 'Payment required'));
    const r = await detectWafBlocking('https://example.com/', 200);
    expect(r.status).toBe('Warn');
    expect(r.blockedUserAgents.length).toBe(3);
  });

  it('counts a Cloudflare interstitial served with a 200 as a refusal', async () => {
    mocked.mockResolvedValue(
      reply(200, '<html><title>Just a moment...</title><body>cf-challenge</body></html>'),
    );
    const r = await detectWafBlocking('https://example.com/', 200, {
      normalHtmlLength: REAL_PAGE.length,
    });
    expect(r.status).toBe('Warn');
    expect(r.blockedUserAgents.length).toBe(3);
  });

  it('counts a tiny captcha page that replaced a long real page as a refusal', async () => {
    mocked.mockResolvedValue(reply(200, '<html><body>Please solve this captcha</body></html>'));
    const r = await detectWafBlocking('https://example.com/', 200, {
      normalHtmlLength: REAL_PAGE.length,
    });
    expect(r.blockedUserAgents.length).toBe(3);
  });

  it('names only the refused bots when some get the page', async () => {
    let call = 0;
    mocked.mockImplementation(async () =>
      ++call === 1 ? reply(403, 'no') : reply(200, REAL_PAGE),
    );
    const r = await detectWafBlocking('https://example.com/', 200, {
      normalHtmlLength: REAL_PAGE.length,
    });
    expect(r.status).toBe('Warn');
    expect(r.blockedUserAgents).toEqual(['OAI-SearchBot']);
  });

  it('passes when every name gets the page', async () => {
    mocked.mockResolvedValue(reply(200, REAL_PAGE));
    const r = await detectWafBlocking('https://example.com/', 200, {
      normalHtmlLength: REAL_PAGE.length,
    });
    expect(r.status).toBe('Pass');
    expect(r.blockedUserAgents).toEqual([]);
  });
});

describe('the names we send are the ones the vendors document', () => {
  it('sends the full user agent strings, and asks for HTML', async () => {
    mocked.mockResolvedValue(reply(200, REAL_PAGE));
    await detectWafBlocking('https://example.com/', 200);
    const sent = mocked.mock.calls.map(
      ([, init]) => (init as { headers: Record<string, string> }).headers,
    );
    expect(sent.map((h) => h['User-Agent'])).toEqual([
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36; compatible; OAI-SearchBot/1.4; +https://openai.com/searchbot',
      'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; ChatGPT-User/1.0; +https://openai.com/bot',
      'Mozilla/5.0 (compatible; PerplexityBot/1.0; +https://perplexity.ai/perplexitybot)',
    ]);
    expect(sent.every((h) => /^text\/html/.test(h.Accept))).toBe(true);
  });
});

describe('an answer that is not an answer is tried again, then left unverified', () => {
  it('passes when a 429 turns into the page on the second try', async () => {
    let call = 0;
    mocked.mockImplementation(async () =>
      ++call === 1 ? reply(429, 'slow down') : reply(200, REAL_PAGE),
    );
    const r = await detectWafBlocking('https://example.com/', 200, {
      normalHtmlLength: REAL_PAGE.length,
    });
    expect(r.status).toBe('Pass');
    expect(mocked).toHaveBeenCalledTimes(4); // one retry, then the two other bots
  });

  it('does not call a rate limit a block: our own requests cause it', async () => {
    mocked.mockResolvedValue(reply(429, 'Too many requests'));
    const r = await detectWafBlocking('https://example.com/', 200);
    expect(r.status).toBe('Warn');
    expect(r.blockedUserAgents).toEqual([]);
    expect(r.unverifiedUserAgents).toEqual(['OAI-SearchBot', 'ChatGPT-User', 'PerplexityBot']);
    expect(r.message).toMatch(/could not/i);
  });

  it('stops asking after a rate limit, so it does not add to it', async () => {
    mocked.mockResolvedValue(reply(429, 'Too many requests'));
    await detectWafBlocking('https://example.com/', 200);
    expect(mocked).toHaveBeenCalledTimes(2); // the first bot and its one retry
  });

  it('does not call a timeout a block', async () => {
    mocked.mockRejectedValue(new Error('Request timeout after 5000ms'));
    const r = await detectWafBlocking('https://example.com/', 200);
    expect(r.status).toBe('Warn');
    expect(r.blockedUserAgents).toEqual([]);
    expect(r.unverifiedUserAgents?.length).toBe(3);
    expect(mocked).toHaveBeenCalledTimes(2);
  });

  it('never fails the page, whatever the probes return', async () => {
    for (const answer of [reply(403, 'no'), reply(429, 'no'), reply(503, 'no')]) {
      mocked.mockResolvedValue(answer);
      expect((await detectWafBlocking('https://example.com/', 200)).status).not.toBe('Fail');
    }
  });
});

describe('the result is kept for the page it was measured on', () => {
  it('stores the result under the page path, not for the whole host', async () => {
    mocked.mockResolvedValue(reply(200, REAL_PAGE));
    await detectWafBlocking('https://example.com/pricing', 200);
    expect(vi.mocked(hostCache.set)).toHaveBeenCalledWith(
      'example.com',
      'waf-detection:/pricing',
      expect.any(String),
      'success',
    );
  });

  it('does not store a result that could not be verified', async () => {
    mocked.mockResolvedValue(reply(429, 'Too many requests'));
    await detectWafBlocking('https://example.com/', 200);
    expect(vi.mocked(hostCache.set)).not.toHaveBeenCalled();
  });
});
