import { fetchWithTimeout } from '../utils/fetchWithTimeout';
import { readBoundedBody } from '../utils/boundedBody';
import { PAGE_TEXT_MAX_BYTES } from './siteAnalysis/fetchPageText';
import { hostCache } from '../utils/hostCache';

export interface WafDetectionResult {
  status: 'Pass' | 'Warn' | 'Fail';
  message: string;
  blockedUserAgents: string[];
  responseCode: number;
}

const AI_BOT_USER_AGENTS = [
  { name: 'PerplexityBot', ua: 'PerplexityBot/1.0' },
  {
    name: 'GPTBot',
    ua: 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; GPTBot/1.0; +https://openai.com/gptbot)',
  },
  { name: 'ClaudeBot', ua: 'ClaudeBot/1.0' },
];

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

/**
 * Detect WAF / bot blocking by making a fetch with AI bot User-Agents
 * and comparing with the normal fetch response.
 */
export async function detectWafBlocking(
  targetUrl: string,
  normalStatusCode: number,
  baseline: WafBaseline = {},
): Promise<WafDetectionResult> {
  const hostname = new URL(targetUrl).hostname;

  // Check cache first
  const cached = hostCache.get(hostname, 'waf-detection');
  if (cached && cached.content) {
    try {
      return JSON.parse(cached.content) as WafDetectionResult;
    } catch {
      // Invalid cache, continue with fresh detection
    }
  }

  const blockedUserAgents: string[] = [];
  let worstResponseCode = 200;
  let hasTimeout = false;

  // Test with a representative AI bot UA
  for (const bot of AI_BOT_USER_AGENTS) {
    try {
      const response = await fetchWithTimeout(
        targetUrl,
        {
          headers: {
            'User-Agent': bot.ua,
            Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
          },
        },
        5000,
      );

      const statusCode = response.status;

      if (statusCode === 403 || statusCode === 401 || statusCode === 429) {
        blockedUserAgents.push(bot.name);
        worstResponseCode = statusCode;
        continue;
      }

      // Check for a challenge page served in place of the content.
      if (statusCode === 200) {
        // Bounded in bytes and time (security audit run-2: the fetch timer
        // stops at the headers). The cap equals the normal-page cap, so the
        // length comparisons in isBotChallengePage keep their meaning.
        const { body: bodyText } = await readBoundedBody(
          response,
          PAGE_TEXT_MAX_BYTES,
          Date.now() + 5000,
        ).catch(() => ({ body: '' }));
        if (isBotChallengePage(bodyText, baseline.normalHtmlLength)) {
          blockedUserAgents.push(bot.name);
          worstResponseCode = 403; // Treat as blocked
          continue;
        }
      }

      // If we got a different status than the normal fetch, mark as warn
      if (statusCode !== normalStatusCode && statusCode >= 400) {
        blockedUserAgents.push(bot.name);
        worstResponseCode = statusCode;
      }
    } catch (error: any) {
      if (error?.message?.includes('timeout')) {
        hasTimeout = true;
        blockedUserAgents.push(bot.name);
      }
      // Connection errors etc — treat as potential blocking
    }
  }

  let result: WafDetectionResult;

  if (blockedUserAgents.length === AI_BOT_USER_AGENTS.length) {
    // All bots blocked
    result = {
      status: 'Fail',
      message: `All tested AI bots are blocked (${blockedUserAgents.join(', ')}).`,
      blockedUserAgents,
      responseCode: worstResponseCode,
    };
  } else if (blockedUserAgents.length > 0) {
    result = {
      status: 'Warn',
      message: `Some AI bots are blocked: ${blockedUserAgents.join(', ')}.`,
      blockedUserAgents,
      responseCode: worstResponseCode,
    };
  } else if (hasTimeout) {
    result = {
      status: 'Warn',
      message: 'Bot detection test timed out — access may be restricted.',
      blockedUserAgents: [],
      responseCode: 0,
    };
  } else {
    result = {
      status: 'Pass',
      message: 'No WAF or bot blocking detected for AI crawlers.',
      blockedUserAgents: [],
      responseCode: normalStatusCode,
    };
  }

  // Cache the result
  hostCache.set(hostname, 'waf-detection', JSON.stringify(result), 'success');
  return result;
}
