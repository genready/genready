/**
 * Does this answer come from a firewall or bot protection, and not from the site?
 *
 * Pure, so the page check, the site checks and the verify step share one answer.
 */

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

function hasChallengeMarker(lower: string): boolean {
  return CHALLENGE_MARKERS.some((m) => lower.includes(m));
}

/**
 * Is this 200 response a bot challenge, or just the real page?
 *
 * Deciding on `body.includes('captcha')` alone reported every site with a
 * reCAPTCHA on its contact form as blocking all AI crawlers, which is the
 * fatal gate: crawlability capped at 10. A challenge page *replaces* the
 * content, so the reliable tell is a response that both reads like a
 * challenge and is nothing like the page a normal fetch returned.
 */
export function isBotChallengePage(body: string, normalHtmlLength?: number): boolean {
  const lower = body.toLowerCase();

  if (hasChallengeMarker(lower)) return true;

  if (!AMBIGUOUS_MARKERS.some((m) => lower.includes(m))) return false;

  // An ambiguous word in a response the size of the real page is a widget or a
  // mention, not a wall.
  if (body.length > CHALLENGE_MAX_BYTES) return false;
  if (normalHtmlLength !== undefined && body.length > normalHtmlLength * 0.5) return false;
  return true;
}

/** The start of an answer is enough to see a challenge page. */
export const CHALLENGE_READ_BYTES = 64 * 1024;

/**
 * Did bot protection answer a request for a site file such as robots.txt?
 *
 * Then we do not know if the file exists. A 404 or 410 is the answer of the
 * site itself, and a 401 or 403 without a sign of bot protection means "no
 * file", as Google reads it. A 200 counts only when it is a small web page that
 * names a challenge: a real robots.txt can have a rule for /captcha/, and a real
 * page can have an article about "Just a moment...".
 */
export function isBotProtectionAnswer(answer: {
  status: number;
  headers: Headers;
  body: string;
}): boolean {
  const { status, headers, body } = answer;
  if (status === 404 || status === 410) return false;
  if (headers.get('cf-mitigated') === 'challenge') return true;
  const start = body.slice(0, CHALLENGE_READ_BYTES);
  if (status >= 400) return isBotChallengePage(start);
  return (
    body.length <= CHALLENGE_MAX_BYTES &&
    /^\s*<(!doctype html|html|head|title)/i.test(start) &&
    hasChallengeMarker(start.toLowerCase())
  );
}
