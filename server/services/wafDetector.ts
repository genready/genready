import { fetchWithTimeout } from '../utils/fetchWithTimeout';
import { readBoundedBody } from '../utils/boundedBody';
import { PAGE_TEXT_MAX_BYTES } from './siteAnalysis/fetchPageText';
import { hostCache } from '../utils/hostCache';

export interface WafDetectionResult {
  /**
   * `Fail` is no longer produced here: a name sent from our server cannot
   * prove a block. It stays in the type for reports from before 2026-11-16,
   * when three refusals read as a block and capped the score at 10.
   */
  status: 'Pass' | 'Warn' | 'Fail';
  message: string;
  /** Crawler names the site refused when we sent them. */
  blockedUserAgents: string[];
  /** Crawler names we got no usable answer for (rate limit, timeout, server error). */
  unverifiedUserAgents?: string[];
  responseCode: number;
  /**
   * Always false on results from this probe: the names came from our server,
   * not from the crawlers' own networks. Absent on older reports.
   */
  verified?: boolean;
}

/**
 * The names we try, with the user agent strings their vendors document
 * (OpenAI: developers.openai.com/api/docs/bots, Perplexity:
 * docs.perplexity.ai/guides/bots, read 2026-11-16). These three read a page to
 * answer or to cite it, which is what the score is about. Anthropic documents
 * its bots by name only, with no full string to send, so none is tried here:
 * a guessed string would test our guess, not the site.
 */
const AI_BOT_USER_AGENTS = [
  {
    name: 'OAI-SearchBot',
    ua: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36; compatible; OAI-SearchBot/1.4; +https://openai.com/searchbot',
  },
  {
    name: 'ChatGPT-User',
    ua: 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; ChatGPT-User/1.0; +https://openai.com/bot',
  },
  {
    name: 'PerplexityBot',
    ua: 'Mozilla/5.0 (compatible; PerplexityBot/1.0; +https://perplexity.ai/perplexitybot)',
  },
];

/** Budget for one probe request. */
const PROBE_TIMEOUT_MS = 5000;
/** Pause before the one retry of a probe that got no usable answer. */
const RETRY_PAUSE_MS = 750;

/**
 * Markers that only appear on an interstitial the WAF serves *instead of* the
 * page. These name the challenge itself, so they stand on their own.
 */
const CHALLENGE_MARKERS = [
  'cf-challenge',
  'cf-browser-verification',
  '_cf_chl_opt',
  'cf_chl_prog',
  'checking your browser before accessing',
  'just a moment...',
  'attention required! | cloudflare',
  'verify you are human',
  'verifying you are human',
  'ddos protection by',
  'incapsula incident id',
  'request unsuccessful. incapsula',
  'please enable cookies and reload the page',
  'enable javascript and cookies to continue',
  'press and hold to confirm you are',
];

/**
 * Words that appear on challenge pages but also on perfectly ordinary ones. A
 * contact form embeds a reCAPTCHA; a privacy policy names it; an article about
 * bot detection discusses it. These only count when the response is clearly
 * not the real page.
 */
const AMBIGUOUS_MARKERS = [
  'captcha',
  'recaptcha',
  'hcaptcha',
  'are you a robot',
  'bot detected',
  'prove you are human',
];

/** A challenge interstitial is small. Real pages are not. */
const CHALLENGE_MAX_BYTES = 15_000;

/**
 * Is this 200 response a bot challenge, or just the real page?
 *
 * Deciding on `body.includes('captcha')` alone reported every site with a
 * reCAPTCHA on its contact form as blocking all AI crawlers, which is the
 * fatal gate: crawlability capped at 10. A challenge page *replaces* the
 * content, so the reliable tell is a response that both reads like a
 * challenge and is nothing like the page a normal fetch returned.
 */
function isBotChallengePage(body: string, normalHtmlLength?: number): boolean {
  const lower = body.toLowerCase();

  if (CHALLENGE_MARKERS.some((m) => lower.includes(m))) return true;

  if (!AMBIGUOUS_MARKERS.some((m) => lower.includes(m))) return false;

  // An ambiguous word in a response the size of the real page is a widget or a
  // mention, not a wall.
  if (body.length > CHALLENGE_MAX_BYTES) return false;
  if (normalHtmlLength !== undefined && body.length > normalHtmlLength * 0.5) return false;
  return true;
}

export interface WafBaseline {
  /** Byte length of the HTML a normal (non-bot) fetch returned. */
  normalHtmlLength?: number;
}

type ProbeOutcome = { kind: 'served' } | { kind: 'refused'; status: number } | { kind: 'unknown' };

/** One request under one crawler name. */
async function probeOnce(
  targetUrl: string,
  userAgent: string,
  normalStatusCode: number,
  baseline: WafBaseline,
): Promise<ProbeOutcome> {
  let response: Response;
  try {
    response = await fetchWithTimeout(
      targetUrl,
      {
        headers: {
          'User-Agent': userAgent,
          Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        },
      },
      PROBE_TIMEOUT_MS,
    );
  } catch {
    // A timeout or a dropped connection: no answer, so nothing to conclude.
    return { kind: 'unknown' };
  }

  const status = response.status;
  // A rate limit is an answer to how fast we ask, not to who asks: this scan
  // sends several requests to the host within seconds. A server error says
  // nothing about the name either.
  if (status === 429 || status >= 500) {
    void response.body?.cancel().catch(() => undefined);
    return { kind: 'unknown' };
  }

  if (status === 200) {
    // A challenge page served in place of the content. Bounded in bytes and
    // time (security audit run-2: the fetch timer stops at the headers). The
    // cap equals the normal-page cap, so the length comparisons in
    // isBotChallengePage keep their meaning.
    const { body } = await readBoundedBody(
      response,
      PAGE_TEXT_MAX_BYTES,
      Date.now() + PROBE_TIMEOUT_MS,
    ).catch(() => ({ body: '' }));
    return isBotChallengePage(body, baseline.normalHtmlLength)
      ? { kind: 'refused', status: 403 }
      : { kind: 'served' };
  }

  void response.body?.cancel().catch(() => undefined);
  // 401, 402 (pay per crawl), 403 and any other client error the normal fetch did not get.
  if (status >= 400 && status !== normalStatusCode) return { kind: 'refused', status };
  return { kind: 'served' };
}

const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Ask for the page under AI crawler names and compare with the normal fetch.
 *
 * What this can and cannot show. The names are sent from our server. A site
 * that verifies crawlers by their network refuses such a request to stop
 * impostors, and lets the real crawler in: WordPress.com hosting answers with
 * a "Checking search engine crawler" challenge. A site that blocks the crawler
 * itself refuses it too. From outside the two look the same. So a refusal is
 * reported as a warning to check, and never as a block: it sets no cap.
 */
export async function detectWafBlocking(
  targetUrl: string,
  normalStatusCode: number,
  baseline: WafBaseline = {},
): Promise<WafDetectionResult> {
  const url = new URL(targetUrl);
  // Per page, not per host: a firewall rule can cover one path and not another.
  const cacheKey = `waf-detection:${url.pathname || '/'}`;

  const cached = hostCache.get(url.hostname, cacheKey);
  if (cached && cached.content) {
    try {
      return JSON.parse(cached.content) as WafDetectionResult;
    } catch {
      // Invalid cache, continue with fresh detection
    }
  }

  const refused: string[] = [];
  const unverified: string[] = [];
  let refusedStatus = 0;

  for (const [index, bot] of AI_BOT_USER_AGENTS.entries()) {
    let outcome = await probeOnce(targetUrl, bot.ua, normalStatusCode, baseline);
    if (outcome.kind === 'unknown') {
      // One dropped request or one rate limit is not evidence. Try once more.
      await pause(RETRY_PAUSE_MS);
      outcome = await probeOnce(targetUrl, bot.ua, normalStatusCode, baseline);
    }

    if (outcome.kind === 'refused') {
      refused.push(bot.name);
      refusedStatus = outcome.status;
    } else if (outcome.kind === 'unknown') {
      // The site is not answering. More requests would add to a rate limit or
      // wait out more timeouts, so the rest stay untested.
      unverified.push(...AI_BOT_USER_AGENTS.slice(index).map((b) => b.name));
      break;
    }
  }

  const total = AI_BOT_USER_AGENTS.length;
  let result: WafDetectionResult;

  if (refused.length > 0) {
    result = {
      status: 'Warn',
      message:
        `${refused.length} of ${total} AI crawler names ${refused.length === 1 ? 'was' : 'were'} refused when we sent ` +
        `${refused.length === 1 ? 'it' : 'them'} from our server: ${refused.join(', ')}. ` +
        "Sites often refuse a crawler name that does not come from the crawler's own network, so the real crawler may still get through.",
      blockedUserAgents: refused,
      unverifiedUserAgents: unverified,
      responseCode: refusedStatus,
      verified: false,
    };
  } else if (unverified.length > 0) {
    result = {
      status: 'Warn',
      message:
        'We could not test how the site answers AI crawler names: it did not answer in time, or it limited the rate of our requests.',
      blockedUserAgents: [],
      unverifiedUserAgents: unverified,
      responseCode: 0,
      verified: false,
    };
  } else {
    result = {
      status: 'Pass',
      message: `The site served the page to all ${total} AI crawler names we tried.`,
      blockedUserAgents: [],
      unverifiedUserAgents: [],
      responseCode: normalStatusCode,
      verified: false,
    };
  }

  // Only an answer is kept. A result we could not verify would repeat one
  // unlucky moment for every scan of the page until the cache expires.
  if (unverified.length === 0) {
    hostCache.set(url.hostname, cacheKey, JSON.stringify(result), 'success');
  }
  return result;
}
