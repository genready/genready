/**
 * HTTP/HTML error page detection heuristics.
 *
 * Returns { shouldFail, errorMessage, errorDetails } indicating whether
 * the fetched page represents an error/login/bot-challenge rather than real content.
 */
import { MIN_CONTENT_LENGTH, MIN_WORD_COUNT, SUBSTANTIAL_WORD_COUNT } from "./config";

export interface ErrorDetectionResult {
  shouldFail: boolean;
  errorMessage: string;
  errorDetails: string[];
}

// Helper function to extract title tag content
function getTitleContent(html: string): string {
  const titleMatch = html.match(/<title[^>]*>([^<]*)<\/title>/i);
  return titleMatch ? titleMatch[1].toLowerCase().trim() : '';
}

// Helper function to extract H1 content
function getH1Content(html: string): string {
  const h1Match = html.match(/<h1[^>]*>([^<]*)<\/h1>/i);
  return h1Match ? h1Match[1].toLowerCase().trim() : '';
}

/**
 * Run the full error-detection pipeline on a fetched page.
 *
 * @param responseStatus  HTTP status code
 * @param pageHtml        The (possibly rendered) HTML of the page
 * @param wordCount       Word count from Readability-extracted text
 * @param extractedTextLength  Character length of extracted text
 */
export function detectPageErrors(
  responseStatus: number,
  pageHtml: string,
  wordCount: number,
  extractedTextLength: number,
): ErrorDetectionResult {
  // Strip <script> and <style> blocks before body-level heuristics so that
  // inline JS strings like console.error("key doesn't exist!") don't trigger
  // false-positive 404/403 detections.
  const htmlLower = pageHtml
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .toLowerCase();

  // Content thresholds (from centralised config)
  const hasMinimalContent = extractedTextLength < MIN_CONTENT_LENGTH || wordCount < MIN_WORD_COUNT;
  const hasSubstantialContent = wordCount >= SUBSTANTIAL_WORD_COUNT;

  let shouldFail = false;
  let errorMessage = "";
  let errorDetails: string[] = [];

  // STEP 1: Check HTTP response status (most reliable indicator)
  if (responseStatus === 403) {
    shouldFail = true;
    errorMessage = "Access to this page is forbidden.";
    errorDetails = [
      "The website is blocking access to this specific page",
      "This could be due to geographic restrictions or access controls",
      "Try analyzing a publicly accessible page on this site"
    ];
  } else if (responseStatus === 404) {
    shouldFail = true;
    errorMessage = "This page was not found.";
    errorDetails = [
      "The URL may have changed or the page no longer exists",
      "Double-check the URL is correct and try again",
      "Try analyzing the main homepage instead"
    ];
  } else if (responseStatus >= 500) {
    shouldFail = true;
    errorMessage = "The website returned a server error.";
    errorDetails = [
      "The site may be experiencing technical difficulties",
      "Try again later when the site is working properly"
    ];
  } else if (responseStatus === 401) {
    shouldFail = true;
    errorMessage = "This page requires authentication to view.";
    errorDetails = [
      "The content is behind a login or paywall",
      "We can only analyze publicly accessible content",
      "Try analyzing a public page that doesn't require sign-in"
    ];
  }

  const pageTitle = getTitleContent(pageHtml);
  const h1Content = getH1Content(pageHtml);

  // STEP 2: Check for error pages indicated by title/H1 (always run - these are strong signals)
  if (!shouldFail) {
    const titleHas403 = pageTitle.includes('403') || pageTitle.includes('forbidden');
    const titleHas404 = pageTitle.includes('404') || (pageTitle.includes('not found') && pageTitle.includes('page'));
    const titleHas500 = pageTitle.includes('500') || pageTitle.includes('server error') || pageTitle.includes('internal error');

    const h1Has403 = h1Content.includes('403') || h1Content.includes('forbidden') || h1Content.includes('access denied');
    const h1Has404 = h1Content.includes('404') || h1Content.includes('not found') || h1Content.includes('page not found');
    const h1Has500 = h1Content.includes('500') || h1Content.includes('server error') || h1Content.includes('internal error');

    if (titleHas403 || h1Has403) {
      shouldFail = true;
      errorMessage = "Access to this page is forbidden.";
      errorDetails = [
        "The website is blocking access to this specific page",
        "This could be due to geographic restrictions or access controls",
        "Try analyzing a publicly accessible page on this site"
      ];
    } else if (titleHas404 || h1Has404) {
      shouldFail = true;
      errorMessage = "This page was not found.";
      errorDetails = [
        "The URL may have changed or the page no longer exists",
        "Double-check the URL is correct and try again",
        "Try analyzing the main homepage instead"
      ];
    } else if (titleHas500 || h1Has500) {
      shouldFail = true;
      errorMessage = "The website returned a server error.";
      errorDetails = [
        "The site may be experiencing technical difficulties",
        "Try again later when the site is working properly"
      ];
    }
  }

  // STEP 3: Check for authentication/login pages
  // Only flag as a login wall when the page has very little content beyond the form.
  // Many legitimate sites (job boards, e-commerce, SaaS) include a login form in
  // the header/sidebar while still serving rich public content.
  if (!shouldFail) {
    const hasPasswordField = /type\s*=\s*["']password["']/i.test(pageHtml);

    if (hasPasswordField) {
      const titleIndicatesLogin = pageTitle.includes('login') || pageTitle.includes('sign in') ||
                                   pageTitle.includes('log in') || pageTitle.includes('authenticate');

      const hasAuthChallengeText = htmlLower.includes('please sign in') || htmlLower.includes('please log in') ||
                                    htmlLower.includes('you must be logged in') || htmlLower.includes('you must log in') ||
                                    htmlLower.includes('sign in to continue') || htmlLower.includes('log in to continue') ||
                                    htmlLower.includes('login required') || htmlLower.includes('sign in required') ||
                                    htmlLower.includes('authentication required') || htmlLower.includes('please authenticate');

      const hasLoginFormAction = /action\s*=\s*["'][^"']*\/(login|signin|sign-in|auth|session|account)[^"']*["']/i.test(pageHtml);

      // Strong signals: title says "login" or explicit auth challenge text → likely a
      // dedicated login page.  Weak signal: form action containing /login or /account
      // → very common on pages that are NOT login walls.
      const isStrongLoginSignal = titleIndicatesLogin || hasAuthChallengeText;
      const isWeakLoginSignal = hasLoginFormAction;

      // For weak signals (form action only), require that the page has minimal real
      // content — a true login wall has almost nothing beyond the form.  Pages with
      // 50+ words of extracted content are real pages that happen to have a login form.
      const LOGIN_WALL_WORD_THRESHOLD = 50;
      const pageHasRealContent = wordCount >= LOGIN_WALL_WORD_THRESHOLD;

      const isLoginPage = isStrongLoginSignal || (isWeakLoginSignal && !pageHasRealContent);

      if (isLoginPage) {
        shouldFail = true;
        errorMessage = "This page requires authentication to view.";
        errorDetails = [
          "The content is behind a login or paywall",
          "We can only analyze publicly accessible content",
          "Try analyzing a public page that doesn't require sign-in"
        ];
      }
    }
  }

  // If we successfully extracted substantial content (200+ words), skip remaining heuristic checks
  if (!shouldFail && hasSubstantialContent) {
    return { shouldFail: false, errorMessage: "", errorDetails: [] };
  }

  // STEP 4-5: Additional heuristics when we have limited content
  if (!shouldFail && !hasSubstantialContent) {
    const bodyHas404 = htmlLower.includes("page not found") || htmlLower.includes("page you're looking for") ||
                        htmlLower.includes("page you are looking for") || htmlLower.includes("couldn't find that page") ||
                        htmlLower.includes("doesn't exist") || htmlLower.includes("does not exist");
    const bodyHas403 = htmlLower.includes("access denied") || htmlLower.includes("permission denied") ||
                        htmlLower.includes("you don't have permission") || htmlLower.includes("not authorized");

    if (bodyHas403) {
      shouldFail = true;
      errorMessage = "Access to this page is forbidden.";
      errorDetails = [
        "The website is blocking access to this specific page",
        "This could be due to geographic restrictions or access controls",
        "Try analyzing a publicly accessible page on this site"
      ];
    } else if (bodyHas404) {
      shouldFail = true;
      errorMessage = "This page was not found.";
      errorDetails = [
        "The URL may have changed or the page no longer exists",
        "Double-check the URL is correct and try again",
        "Try analyzing the main homepage instead"
      ];
    }

    // STEP 5: If we got minimal content, check for bot protection and SPA indicators
    if (!shouldFail && hasMinimalContent) {
      const hasCaptcha = htmlLower.includes('captcha') || htmlLower.includes('recaptcha') || htmlLower.includes('hcaptcha') || htmlLower.includes('cf-challenge');
      const hasCloudflareChallenge = (htmlLower.includes('cloudflare') && htmlLower.includes('checking your browser')) ||
                                      (htmlLower.includes('cf-ray') && htmlLower.includes('just a moment'));
      const hasBotChallenge = (htmlLower.includes('bot detected') || htmlLower.includes('bot verification') ||
                               htmlLower.includes('are you a robot') || htmlLower.includes('prove you are human'));

      const hasReactRoot = pageHtml.includes('id="root"') || pageHtml.includes('id="app"') || pageHtml.includes('id="__next"');
      const hasMinimalBody = pageHtml.match(/<body[^>]*>[\s\S]{0,500}<\/body>/i);
      const hasScriptBundles = htmlLower.includes('bundle.js') || htmlLower.includes('main.js') || htmlLower.includes('app.js');

      if (hasCaptcha || hasCloudflareChallenge || hasBotChallenge) {
        shouldFail = true;
        errorMessage = "This website has bot protection that prevents automated analysis.";
        errorDetails = [
          "The site uses CAPTCHA or bot detection that blocks our analysis tool",
          "Try analyzing a different page on the same domain that may have less protection",
          "Some pages like blog posts or documentation may be more accessible"
        ];
      } else if (hasReactRoot || hasMinimalBody || hasScriptBundles) {
        shouldFail = true;
        errorMessage = "This page uses heavy JavaScript and renders content dynamically.";
        errorDetails = [
          "The page content is loaded via JavaScript after the initial page load",
          "Single-page applications (React, Vue, Angular) often have this limitation",
          "Try analyzing a page with server-rendered content instead",
          "Blog posts, documentation pages, and static content pages usually work better"
        ];
      } else {
        shouldFail = true;
        errorMessage = "No readable content was found on this page.";
        errorDetails = [
          "The page may be empty or contain only images/media without text",
          "The content structure may not be recognizable by our analysis tool",
          "Try analyzing a different page with more text content"
        ];
      }
    }
  }

  return { shouldFail, errorMessage, errorDetails };
}

/**
 * Format error details into a full error message string for storage.
 */
export function formatErrorMessage(errorMessage: string, errorDetails: string[]): string {
  return errorDetails.length > 0
    ? `${errorMessage}\n\n**What you can try:**\n${errorDetails.map(d => `• ${d}`).join('\n')}`
    : errorMessage;
}
