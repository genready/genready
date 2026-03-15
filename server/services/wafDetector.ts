import { fetchWithTimeout } from '../utils/fetchWithTimeout';
import { hostCache } from '../utils/hostCache';

export interface WafDetectionResult {
  status: 'Pass' | 'Warn' | 'Fail';
  message: string;
  blockedUserAgents: string[];
  responseCode: number;
}

const AI_BOT_USER_AGENTS = [
  { name: 'PerplexityBot', ua: 'PerplexityBot/1.0' },
  { name: 'GPTBot', ua: 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; GPTBot/1.0; +https://openai.com/gptbot)' },
  { name: 'ClaudeBot', ua: 'ClaudeBot/1.0' },
];

/**
 * Detect WAF / bot blocking by making a fetch with AI bot User-Agents
 * and comparing with the normal fetch response.
 */
export async function detectWafBlocking(
  targetUrl: string,
  normalStatusCode: number,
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
            'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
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

      // Check for CAPTCHA / challenge page indicators
      if (statusCode === 200) {
        const bodyText = await response.text();
        const bodyLower = bodyText.toLowerCase();
        const isCaptcha =
          bodyLower.includes('captcha') ||
          bodyLower.includes('recaptcha') ||
          bodyLower.includes('hcaptcha') ||
          bodyLower.includes('cf-challenge') ||
          (bodyLower.includes('checking your browser') && bodyLower.includes('cloudflare')) ||
          bodyLower.includes('bot detected') ||
          bodyLower.includes('are you a robot');

        if (isCaptcha) {
          blockedUserAgents.push(bot.name);
          worstResponseCode = 403; // Treat as blocked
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
