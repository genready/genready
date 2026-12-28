import { AI_TEXT_MULTIPLIER_CURVE } from './scoring';

/**
 * The points and limits that /how-the-score-works shows. The scoring code in
 * server/services/crawlabilityAnalysis.ts and shared/scoring.ts decides them.
 * server/tests/scoreFacts.test.ts runs that code and fails when a number here
 * is not the same. The weights of the content part come from contentCategories.
 */
export const HALF = 50;

export const CRAWLABILITY_CHECKS = [
  {
    key: 'https',
    label: 'HTTPS Security',
    points: 18,
    known:
      'It protects your visitors, and Google uses it as a small ranking signal. We know of no AI company that asks for it.',
  },
  {
    key: 'robots_txt',
    label: 'AI Access Rules',
    points: 18,
    known: 'OpenAI, Anthropic and Perplexity publish how their bots use robots.txt.',
  },
  {
    key: 'waf_detection',
    label: 'Firewall',
    points: 15,
    known: 'A bot that a firewall refuses does not get the page. We test only from our own server.',
  },
  {
    key: 'ttfb',
    label: 'Loading Speed',
    points: 10,
    known:
      'OpenAI, Anthropic and Perplexity do not publish their time limits. The limits are our own choice.',
  },
  {
    key: 'xml_sitemap',
    label: 'Site Map',
    points: 10,
    known:
      'Google and Bing use it. OpenAI, Anthropic and Perplexity do not say if their bots read it.',
  },
  {
    key: 'ai_meta_directives',
    label: 'Meta Tags',
    points: 8,
    known: 'Google follows noindex. We know of no large AI company that says it follows noai.',
  },
  {
    key: 'html_size',
    label: 'Page Size',
    points: 7,
    known:
      'Googlebot reads the first 2 MB. OpenAI, Anthropic and Perplexity do not publish a limit. Ours is our own choice.',
  },
  {
    key: 'paywall',
    label: 'Paywall Block',
    points: 5,
    known: 'A bot without a login gets only the free part of a page.',
  },
  {
    key: 'llm_txt',
    label: 'LLM File',
    points: 4,
    known: 'Some coding agents read llms.txt. Google Search ignores it.',
  },
  {
    key: 'alt_text',
    label: 'Image Descriptions',
    points: 3,
    known: 'They help people who cannot see the image, and software that reads only text.',
  },
  {
    key: 'internal_links',
    label: 'Internal Links',
    points: 2,
    known: 'People and bots follow links to find more pages.',
  },
] as const;

/** Points that the crawlability score loses at most, next to the checks above. */
export const MAX_DEDUCTIONS = { javascript: 15, extractor: 10 } as const;

/** The highest crawlability score that a page with this problem can get. */
export const CRAWLABILITY_CAPS = [
  {
    cap: 10,
    problem:
      'robots.txt blocks every AI search bot, or a site in your account refuses our own bot but sends the page to a browser name',
  },
  { cap: 15, problem: 'At least 90% of the text needs JavaScript' },
  { cap: 30, problem: 'No HTTPS, a paywall, or a noindex tag' },
  { cap: 35, problem: 'At least 50% of the text needs JavaScript' },
  { cap: 50, problem: 'robots.txt blocks a part of the AI search bots' },
  { cap: 55, problem: 'At least 30% of the text needs JavaScript' },
] as const;

/** 1 point for each agent standard that we find, up to this number. */
export const MAX_AGENT_BONUS = 4;

/** Points out of 100 that an author name can add to the content score. */
export const MAX_AUTHOR_BONUS = 5;

/** Percent that the opinion of an AI model about the tone can move the content score. */
export const MAX_TONE_CHANGE = 1;

/** Percent of the content score that a page full of stock phrases can lose. */
export const MAX_STOCK_PHRASE_LOSS = Math.round(
  (1 - Math.min(...AI_TEXT_MULTIPLIER_CURVE.map(([, multiplier]) => multiplier))) * 100,
);
