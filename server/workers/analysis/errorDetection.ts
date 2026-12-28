/**
 * HTTP/HTML error page detection heuristics.
 *
 * Returns { shouldFail, errorMessage, errorDetails } indicating whether
 * the fetched page represents an error/login/bot-challenge rather than real content.
 *
 * ── Evidence precedence ────────────────────────────────────────────────────
 *
 * This is the only check in the pipeline that can refuse to produce a report,
 * so it ranks its evidence and stops at the strongest available:
 *
 *   1. The HTTP status line. The server's own statement about the resource.
 *   2. The redirect destination. A request that lands on /404 was answered by
 *      a server that routed it to its error page; that is also server-stated.
 *   3. HTML heuristics, for soft errors — a 200 response carrying an error
 *      page. These are guesses about someone else's markup, so they defer to
 *      a 200 response with a substantial extracted body.
 *
 * Rule 3 is a deliberate trade. A soft 404 that ships 200+ words of extracted
 * article text will be scored as a real page; the alternative, letting a
 * substring in a <title> outrank a 480-word article, cost real users their
 * whole report ("Trusted by 500+ teams", "How to Fix a 404 Error in
 * WordPress", "Forbidden City Travel Guide"). Extraction strips nav and
 * boilerplate, so genuine error pages land well under that bar.
 */
import { MIN_CONTENT_LENGTH, MIN_WORD_COUNT, SUBSTANTIAL_WORD_COUNT } from './config';
import { firstElementBody, firstOpenTags, stripBlocks } from './htmlStrip';
import { MAX_HTML_DEPTH } from '../../utils/htmlDepth';
import { pageCut } from '../../utils/pageTree';
import { crawlerName } from '@shared/crawlerName';

export interface ErrorDetectionResult {
  shouldFail: boolean;
  errorMessage: string;
  errorDetails: string[];
}

/**
 * Response-level facts about how the page was served. All optional: a caller
 * that only has the HTML still gets the HTML heuristics.
 */
export interface PageResponseContext {
  /** The URL the user asked us to analyse. */
  requestedUrl?: string;
  /** Where the request actually ended up, after following redirects. */
  finalUrl?: string;
  /** Response headers, as a Headers instance or a plain bag. */
  headers?: Headers | Record<string, string>;
}

// ── Canned verdicts ─────────────────────────────────────────────────────────

const NOT_FOUND: ErrorDetectionResult = {
  shouldFail: true,
  errorMessage: 'This page was not found.',
  errorDetails: [
    'The URL may have changed or the page no longer exists',
    'Double-check the URL is correct and try again',
    'Try analyzing the main homepage instead',
  ],
};

const TOO_DEEP: ErrorDetectionResult = {
  shouldFail: true,
  errorMessage: `This page nests its HTML elements more than ${MAX_HTML_DEPTH.toLocaleString('en-US')} levels deep, so we cannot analyze it.`,
  errorDetails: [
    'Real pages nest fewer than 100 levels. This depth usually comes from unclosed tags in a template',
    'Browsers and AI crawlers can also slow down or give up on markup this deep',
    'Close the open tags, then scan the page again',
  ],
};

const TOO_MUCH_MARKUP: ErrorDetectionResult = {
  shouldFail: true,
  errorMessage: 'This page has too much markup, so we cannot analyze it.',
  errorDetails: [
    'We read elements, attributes and comments only up to a limit. Most pages have fewer than 4,000 elements and stay far below it',
    'A report on only the first part of the page would be wrong, so we did not make one',
    'Split very long lists and tables into more pages, or close tags that a template leaves open. Then scan the page again',
  ],
};

const FORBIDDEN: ErrorDetectionResult = {
  shouldFail: true,
  errorMessage: 'Access to this page is forbidden.',
  errorDetails: [
    'The website is blocking access to this specific page',
    'This could be due to geographic restrictions or access controls',
    'Try analyzing a publicly accessible page on this site',
  ],
};

const PAYMENT_REQUIRED: ErrorDetectionResult = {
  shouldFail: true,
  errorMessage: 'This site charges AI crawlers to read this page (HTTP 402 Payment Required).',
  errorDetails: [
    'The site uses pay-per-crawl (for example Cloudflare pay per crawl), so crawlers that do not pay get a short notice instead of the page',
    'AI assistants and search engines that do not pay cannot read or cite this page',
    'To analyze it, allow GenReady in your pay-per-crawl settings, or try a page that is not charged for',
  ],
};

const GONE: ErrorDetectionResult = {
  shouldFail: true,
  errorMessage: 'This page has been removed.',
  errorDetails: [
    'The server reports this URL as permanently gone',
    'Try analyzing a page that is still published',
  ],
};

const SERVER_ERROR: ErrorDetectionResult = {
  shouldFail: true,
  errorMessage: 'The website returned a server error.',
  errorDetails: [
    'The site may be experiencing technical difficulties',
    'Try again later when the site is working properly',
  ],
};

const NEEDS_AUTH: ErrorDetectionResult = {
  shouldFail: true,
  errorMessage: 'This page requires authentication to view.',
  errorDetails: [
    'The content is behind a login or paywall',
    'We can only analyze publicly accessible content',
    "Try analyzing a public page that doesn't require sign-in",
  ],
};

const BOT_PROTECTED: ErrorDetectionResult = {
  shouldFail: true,
  errorMessage: 'This website has bot protection that prevents automated analysis.',
  errorDetails: [
    'The site uses CAPTCHA or bot detection that blocks our analysis tool',
    'Try analyzing a different page on the same domain that may have less protection',
    'Some pages like blog posts or documentation may be more accessible',
  ],
};

const JS_ONLY: ErrorDetectionResult = {
  shouldFail: true,
  errorMessage: 'This page uses heavy JavaScript and renders content dynamically.',
  errorDetails: [
    'The page content is loaded via JavaScript after the initial page load',
    'Single-page applications (React, Vue, Angular) often have this limitation',
    'Try analyzing a page with server-rendered content instead',
    'Blog posts, documentation pages, and static content pages usually work better',
  ],
};

const NO_CONTENT: ErrorDetectionResult = {
  shouldFail: true,
  errorMessage: 'No readable content was found on this page.',
  errorDetails: [
    'The page may be empty or contain only images/media without text',
    'The content structure may not be recognizable by our analysis tool',
    'Try analyzing a different page with more text content',
  ],
};

const OK: ErrorDetectionResult = { shouldFail: false, errorMessage: '', errorDetails: [] };

// ── HTML helpers ────────────────────────────────────────────────────────────

function stripTags(fragment: string): string {
  return fragment
    .replace(/<[^<>]*>/g, ' ')
    .replace(/\s+/g, ' ')
    .toLowerCase()
    .trim();
}

/** Text of the first <title>, lower-cased. */
function getTitleContent(html: string): string {
  const title = firstElementBody(html, 'title');
  return title === null ? '' : stripTags(title);
}

/**
 * Text of the first <h1>, lower-cased. Reads through nested markup: error
 * pages routinely wrap the status in a span (`<h1><span>404</span> Not
 * Found</h1>`), which a `[^<]*` capture truncates to nothing.
 */
function getH1Content(html: string): string {
  const h1 = firstElementBody(html, 'h1');
  return h1 === null ? '' : stripTags(h1);
}

/**
 * Drop a trailing site-name suffix: "Page Not Found | Acme" → "page not found".
 * Only the last segment goes, so "404: The Complete Guide" keeps its subtitle.
 */
function withoutSiteSuffix(title: string): string {
  const parts = title.split(/\s+[|–—·]\s+|\s+-\s+/);
  return (parts.length > 1 ? parts.slice(0, -1).join(' ') : title).trim();
}

// ── Error-shaped text patterns ──────────────────────────────────────────────

/**
 * Titles and headings that cannot be anything but an error page: the whole
 * string is the error phrase. Trusted at any content length, because no
 * article is titled exactly "404 Not Found".
 */
const EXCLUSIVE_ERROR_TEXT: RegExp[] = [
  /^(error[\s:-]*)?(400|401|403|404|410|500|502|503|504)$/,
  /^(error[\s:-]*)?(404|410)[\s:-]*(page\s+)?not\s+found$/,
  /^(page\s+)?not\s+found$/,
  /^(error[\s:-]*)?403[\s:-]*forbidden$/,
  /^forbidden$/,
  /^access\s+(denied|forbidden)$/,
  /^(error[\s:-]*)?(500|502|503)[\s:-]*((internal\s+)?server\s+error|bad\s+gateway|service\s+unavailable)$/,
  /^(internal\s+)?server\s+error$/,
  /^(oops|sorry)[!,.\s]*(page\s+)?not\s+found$/,
  /^(this\s+)?page\s+(could\s+not|couldn'?t)\s+be\s+found$/,
  /^(this\s+)?page\s+(does\s+not|doesn'?t)\s+exist$/,
];

/**
 * Error-shaped text that could plausibly appear in a real title, so it only
 * counts on a page with no substantial body. A bare status number must sit at
 * the start or next to an error word: "Fortune 500 Companies" and "HTTP
 * Status Codes Explained: 404, 403, 500 and More" are articles.
 */
const STATUS_IN_ERROR_CONTEXT: RegExp[] = [
  /^(error[\s:-]*)?(400|401|403|404|410|500|502|503|504)\b/,
  /\b(400|401|403|404|410|500|502|503|504)\s*[-–—:|]?\s*(not\s+found|forbidden|gone|error|unavailable|bad\s+gateway)/,
  /\b(not\s+found|forbidden|gone|unavailable)\s*[-–—:|]?\s*(400|401|403|404|410|500|502|503|504)\b/,
];

/** Body copy that only appears on an error page. */
const STRONG_BODY_NOT_FOUND: string[] = [
  'page not found',
  "page you're looking for",
  'page you are looking for',
  "couldn't find that page",
  'could not find that page',
  'page cannot be found',
  'page could not be found',
];

const STRONG_BODY_FORBIDDEN: string[] = [
  'access denied',
  'permission denied',
  "you don't have permission",
  'not authorized',
];

/**
 * Body copy that reads as a 404 but is also ordinary prose. "If the config
 * file does not exist, the CLI creates one" is a sentence in a reference
 * page, so these need a second signal before they count.
 */
const WEAK_BODY_ERROR: string[] = ["doesn't exist", 'does not exist', 'no longer available'];

/** Headings that hint at an error page without naming one. */
const WEAK_HEADING_ERROR: RegExp[] = [
  /^(oops|uh[\s-]?oh|whoops)\b/,
  /^sorry\b/,
  /\bunavailable$/,
  /\bsomething went wrong\b/,
];

/** Paths a site routes to when it has nothing to serve. */
const ERROR_PATH =
  /^\/(?:(?:400|401|403|404|410|500|502|503)(?:\.\w+)?|errors?|not[-_]?found|page[-_]?not[-_]?found|no[-_]?such[-_]?page)\/?$/i;

// ── Response-level checks ───────────────────────────────────────────────────

function headerValue(headers: PageResponseContext['headers'], name: string): string | null {
  if (!headers) return null;
  if (typeof (headers as Headers).get === 'function') return (headers as Headers).get(name);
  const bag = headers as Record<string, string>;
  return bag[name] ?? bag[name.toLowerCase()] ?? null;
}

function pathOf(url: string | undefined): string | null {
  if (!url) return null;
  try {
    return new URL(url).pathname;
  } catch {
    return null;
  }
}

/** Compare paths ignoring a trailing slash, so /a and /a/ are the same page. */
function samePath(a: string, b: string): boolean {
  const trim = (p: string) => (p.length > 1 ? p.replace(/\/+$/, '') : p);
  return trim(a) === trim(b);
}

/**
 * Did the server route this request to its error page? Only a *change* of
 * path counts: someone deliberately analysing their own /404 has not been
 * redirected anywhere, and that page is judged on its content like any other.
 */
function redirectedToErrorPage(ctx: PageResponseContext): boolean {
  const from = pathOf(ctx.requestedUrl);
  const to = pathOf(ctx.finalUrl);
  if (from === null || to === null) return false;
  if (samePath(from, to)) return false;
  return ERROR_PATH.test(to);
}

/** Pick the verdict matching whichever error the page's text describes. */
function classifyErrorText(text: string): ErrorDetectionResult {
  if (/\b(403|401)\b|forbidden|access denied|not authorized/.test(text)) return FORBIDDEN;
  if (/\b410\b|\bgone\b/.test(text)) return GONE;
  if (/\b(500|502|503|504)\b|server error|internal error|bad gateway/.test(text)) {
    return SERVER_ERROR;
  }
  return NOT_FOUND;
}

// ── Main ────────────────────────────────────────────────────────────────────

/**
 * Run the full error-detection pipeline on a fetched page.
 *
 * @param responseStatus  HTTP status code of the final response
 * @param pageHtml        The (possibly rendered) HTML of the page
 * @param wordCount       Word count from the extracted text
 * @param extractedTextLength  Character length of extracted text
 * @param response        Optional response-level context (redirects, headers)
 */
export function detectPageErrors(
  responseStatus: number,
  pageHtml: string,
  wordCount: number,
  extractedTextLength: number,
  response: PageResponseContext = {},
): ErrorDetectionResult {
  // ── 1. The HTTP status line ───────────────────────────────────────────────
  // The server's own verdict on the resource. Nothing in the HTML overrides it.
  if (responseStatus === 403) return FORBIDDEN;
  if (responseStatus === 402) return PAYMENT_REQUIRED;
  if (responseStatus === 404) return NOT_FOUND;
  if (responseStatus === 410) return GONE;
  if (responseStatus === 401) return NEEDS_AUTH;
  if (responseStatus >= 500) return SERVER_ERROR;

  // ── 2. The redirect destination ───────────────────────────────────────────
  // Also server-stated: the site answered this URL by routing it to /404.
  if (redirectedToErrorPage(response)) return NOT_FOUND;

  // The parser stops at its limits, and then has only the first part of the
  // page. A clear reason beats a report built on that part.
  const cut = pageCut(pageHtml);
  if (cut) return cut === 'depth' ? TOO_DEEP : TOO_MUCH_MARKUP;

  // ── 3. HTML heuristics, for soft errors ───────────────────────────────────
  const htmlLower = stripBlocks(stripBlocks(pageHtml, 'script'), 'style').toLowerCase();

  const hasMinimalContent = extractedTextLength < MIN_CONTENT_LENGTH || wordCount < MIN_WORD_COUNT;
  const hasSubstantialContent = wordCount >= SUBSTANTIAL_WORD_COUNT;

  const pageTitle = getTitleContent(pageHtml);
  const h1Content = getH1Content(pageHtml);
  const titleCore = withoutSiteSuffix(pageTitle);

  // Everything below is a guess about someone else's markup. A 200 response
  // with a real article body wins — including when that body is an article
  // *about* an error. MDN's page for HTTP 404 carries the H1 "404 Not Found"
  // and 378 words of documentation; so does every other status-code
  // reference on the web. No title or heading pattern is specific enough to
  // outrank a real body, so none of them is allowed to try.
  if (hasSubstantialContent) return OK;

  // 3a. A title or heading that is nothing but an error phrase.
  const exclusivelyError = (text: string) =>
    text.length > 0 && EXCLUSIVE_ERROR_TEXT.some((re) => re.test(text));

  if (exclusivelyError(titleCore) || exclusivelyError(h1Content)) {
    return classifyErrorText(`${titleCore} ${h1Content}`);
  }

  // 3b. Authentication walls. Every login signal is gated on the page having
  // no real content: sites routinely put a sign-in form in the header, and
  // help articles are routinely titled "How to Sign In to Your Account".
  if (/type\s*=\s*["']password["']/i.test(pageHtml)) {
    const titleIndicatesLogin = /\b(log\s?in|sign\s?in|authenticate|authentication)\b/.test(
      pageTitle,
    );
    const hasAuthChallengeText =
      htmlLower.includes('please sign in') ||
      htmlLower.includes('please log in') ||
      htmlLower.includes('you must be logged in') ||
      htmlLower.includes('you must log in') ||
      htmlLower.includes('sign in to continue') ||
      htmlLower.includes('log in to continue') ||
      htmlLower.includes('login required') ||
      htmlLower.includes('sign in required') ||
      htmlLower.includes('authentication required') ||
      htmlLower.includes('please authenticate');
    const hasLoginFormAction =
      /action\s*=\s*["'][^"']*\/(login|signin|sign-in|auth|session|account)[^"']*["']/i.test(
        pageHtml,
      );

    if (titleIndicatesLogin || hasAuthChallengeText || hasLoginFormAction) return NEEDS_AUTH;
  }

  // 3c. Error-shaped text, weighed. A decisive signal stands alone; weak ones
  // need a second opinion before they cost the user their report.
  const errorText = `${pageTitle} ${h1Content}`;

  if (STRONG_BODY_FORBIDDEN.some((p) => htmlLower.includes(p))) return FORBIDDEN;
  if (STRONG_BODY_NOT_FOUND.some((p) => htmlLower.includes(p))) return NOT_FOUND;
  if (STATUS_IN_ERROR_CONTEXT.some((re) => re.test(titleCore) || re.test(h1Content))) {
    return classifyErrorText(errorText);
  }

  const weakSignals =
    (WEAK_BODY_ERROR.some((p) => htmlLower.includes(p)) ? 1 : 0) +
    (WEAK_HEADING_ERROR.some((re) => re.test(h1Content) || re.test(titleCore)) ? 1 : 0);

  // `noindex` never fails a page by itself — plenty of healthy pages are
  // deliberately noindexed — but a site telling search engines to skip a
  // thin, error-shaped page is corroboration.
  const noindex = (headerValue(response.headers, 'x-robots-tag') ?? '')
    .toLowerCase()
    .includes('noindex');
  const corroboration = (noindex ? 1 : 0) + (hasMinimalContent ? 1 : 0);

  if (weakSignals > 0 && weakSignals + corroboration >= 2) return classifyErrorText(errorText);

  // 3d. Nothing readable came back at all. Report why, so the user knows
  // whether to blame the page, a bot wall, or client-side rendering.
  if (hasMinimalContent) {
    const hasCaptcha =
      htmlLower.includes('captcha') ||
      htmlLower.includes('recaptcha') ||
      htmlLower.includes('hcaptcha') ||
      htmlLower.includes('cf-challenge');
    const hasCloudflareChallenge =
      (htmlLower.includes('cloudflare') && htmlLower.includes('checking your browser')) ||
      (htmlLower.includes('cf-ray') && htmlLower.includes('just a moment'));
    const hasBotChallenge =
      htmlLower.includes('bot detected') ||
      htmlLower.includes('bot verification') ||
      htmlLower.includes('are you a robot') ||
      htmlLower.includes('prove you are human');

    if (hasCaptcha || hasCloudflareChallenge || hasBotChallenge) return BOT_PROTECTED;

    const hasReactRoot =
      pageHtml.includes('id="root"') ||
      pageHtml.includes('id="app"') ||
      pageHtml.includes('id="__next"');
    // The body holds at most 500 characters. indexOf, not a regex: /<body[^>]*>[\s\S]{0,500}/
    // cost ~1000 steps per '<body' and a hostile page repeats it (audit run-3).
    const [body] = firstOpenTags(pageHtml, 'body', 1);
    const bodyEnd = body ? pageHtml.toLowerCase().indexOf('</body>', body[1]) : -1;
    const hasMinimalBody = body !== undefined && bodyEnd !== -1 && bodyEnd - body[1] <= 500;
    const hasScriptBundles =
      htmlLower.includes('bundle.js') ||
      htmlLower.includes('main.js') ||
      htmlLower.includes('app.js');

    if (hasReactRoot || hasMinimalBody || hasScriptBundles) return JS_ONLY;

    return NO_CONTENT;
  }

  return OK;
}

const REFUSAL_NAMES: Record<number, string> = {
  401: 'sign-in required',
  402: 'payment required',
  403: 'forbidden',
};

const bareHost = (url: string) => new URL(url).hostname.replace(/^www\./, '');

/**
 * The verdict for a site that refused our crawler, when no second request with
 * the name of a browser is allowed: the user has not added the site, or the site
 * sends a browser on to a site that the user has not added. The text says no more
 * than what we saw. The API and the email of a scheduled scan show only
 * `errorMessage`, so it holds what the owner can do. The page of the report shows
 * a text to other people only when it has details.
 */
export function crawlerRefused(input: {
  status: number;
  requestedUrl: string;
  /** The address after redirects: its site gave the refusal. */
  finalUrl: string;
  isSignedIn: boolean;
  /** The site of `finalUrl` is in the sites of the user, only the requested one is not. */
  isFinalAdded?: boolean;
  /** The sites of the user could not be read. */
  areSitesUnknown?: boolean;
  /** The address on another site that a browser is sent to. We did not go there. */
  browserSentTo?: string;
}): ErrorDetectionResult {
  const host = bareHost(input.finalUrl);
  const isRedirected = host !== bareHost(input.requestedUrl);
  const name = REFUSAL_NAMES[input.status];
  const refusal = `refused our crawler, ${crawlerName()}, with HTTP ${input.status}${name ? ` (${name})` : ''}`;

  let what = isRedirected
    ? `The page redirects to ${host}, which ${refusal}, so we did not read it.`
    : `${host} ${refusal}, so we did not read the page.`;
  const add = `${input.isSignedIn ? '' : 'sign in or create a free account, '}add it to your sites`;
  let next = isRedirected
    ? `If ${host} is your site, ${add}, then scan the final address.`
    : `If this is your site, ${add}, then scan again.`;

  if (input.browserSentTo) {
    const otherHost = bareHost(input.browserSentTo);
    what = `${host} ${refusal}, and sends a browser on to ${otherHost}, so we made no report.`;
    next = `If ${otherHost} is your site too, make sure that it is in your sites, then scan again.`;
  } else if (input.areSitesUnknown) {
    next = 'We could not check your sites, so scan again in a few minutes.';
  } else if (isRedirected && input.isFinalAdded) {
    // Everybody with the link reads this, so it does not say whose site it is.
    next = `If ${host} is in your sites, scan the final address.`;
  }
  return {
    shouldFail: true,
    errorMessage: `${what} ${next}`,
    errorDetails: [
      'For a site in your sites, a scan asks once more with the name of a desktop browser. You get the full report if the site sends the page.',
    ],
  };
}

/** True when the stored message of a failed report says that the page does not exist. */
export function isPageGone(errorMessage: string | null | undefined): boolean {
  return [NOT_FOUND, GONE].some((verdict) => errorMessage?.startsWith(verdict.errorMessage));
}

/**
 * Format error details into a full error message string for storage.
 */
export function formatErrorMessage(errorMessage: string, errorDetails: string[]): string {
  return errorDetails.length > 0
    ? `${errorMessage}\n\n**What you can try:**\n${errorDetails.map((d) => `• ${d}`).join('\n')}`
    : errorMessage;
}
