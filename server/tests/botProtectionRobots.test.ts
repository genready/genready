import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../utils/fetchWithTimeout', () => ({ fetchWithTimeout: vi.fn() }));

import { fetchWithTimeout } from '../utils/fetchWithTimeout';
import { isBotProtectionAnswer } from '../utils/botProtection';
import { hostCache } from '../utils/hostCache';
import { fetchRobotsTxt, fetchSitemap } from '../utils/crawlFetchers';
import { analyzeCrawlability } from '../services/crawlabilityAnalysis';
import { detectAiUsagePreferences } from '../services/agentReadinessAnalysis';
import { verifyFindings } from '../services/findings/verifyService';
import { projectChecklist } from '../services/findings/project';
import { uncheckedReportRules } from '../services/findings/uncheckedRules';

/**
 * One rule for robots.txt in the scan and in the verify step: an answer of
 * bot protection is no answer. Any other 4xx is "no file", as Google reads it.
 */
const html =
  (status: number, body: string, headers: Record<string, string> = {}) =>
  () =>
    new Response(body, { status, headers: { 'content-type': 'text/html', ...headers } });
const CHALLENGE = '<!doctype html><title>Just a moment...</title><script>_cf_chl_opt</script>';
const REAL_TEXT = 'User-agent: *\n# just a moment...\nDisallow: /captcha/';

const PROTECTED: Array<[string, () => Response]> = [
  ['a 403 with a challenge page', html(403, CHALLENGE)],
  ['a 403 that Cloudflare marks as a challenge', html(403, '', { 'cf-mitigated': 'challenge' })],
  [
    'a 403 with a Cloudflare block page',
    html(403, '<title>Attention Required! | Cloudflare</title>'),
  ],
  ['a 401 with a CAPTCHA page', html(401, '<p>Solve the captcha</p>')],
  ['a 200 with a challenge page', html(200, CHALLENGE)],
];
const NO_FILE: Array<[string, () => Response]> = [
  ['a plain 403', html(403, '<h1>403 Forbidden</h1>')],
  ['a plain 401', html(401, 'Login')],
  ['a 404', html(404, CHALLENGE)],
];

const item = {
  severity: 'high' as const,
  category: 'crawlability' as const,
  metric: 'AI Access Rules',
  problem: 'GPTBot is blocked in robots.txt.',
  fix: 'Allow it.',
};
const PAGE = 'https://example.com/pricing';

async function verify() {
  const [result] = await verifyFindings(projectChecklist([item], { url: PAGE }));
  return result.status;
}

const page = () =>
  analyzeCrawlability(PAGE, '<html><body><h1>Pricing</h1></body></html>', {
    normalStatusCode: 200,
  });

function site(robots: () => Response) {
  vi.mocked(fetchWithTimeout).mockImplementation(async (url) =>
    String(url).endsWith('/robots.txt')
      ? robots()
      : new Response('<h1>Pricing</h1>', { status: String(url) === PAGE ? 200 : 404 }),
  );
}

beforeEach(() => hostCache.clear());

describe('robots.txt behind bot protection', () => {
  it.each(PROTECTED)(
    'is unread after %s, in the scan and in the verify step',
    async (_n, robots) => {
      site(robots);
      const read = await fetchRobotsTxt('example.com', 'https://example.com');
      expect(read).toMatchObject({ content: null, status: 'error', botProtection: true });
      expect(await verify()).toBe('unverifiable');
    },
  );

  it.each(NO_FILE)(
    'is no file after %s, in the scan and in the verify step',
    async (_n, robots) => {
      site(robots);
      const read = await fetchRobotsTxt('example.com', 'https://example.com');
      expect(read).toMatchObject({ content: null, status: 'not_found' });
      expect(await verify()).toBe('verified');
    },
  );

  it('reads a real file that has the words of a challenge', async () => {
    site(() => new Response(REAL_TEXT, { headers: { 'content-type': 'text/plain' } }));
    const read = await fetchRobotsTxt('example.com', 'https://example.com');
    expect(read).toMatchObject({ content: REAL_TEXT, status: 'success' });
  });

  it('reads a page as large as a real one as a page, also with the words of a challenge', () => {
    const answer = (length: number, status = 200) =>
      isBotProtectionAnswer({
        status,
        headers: new Headers(),
        body: `${CHALLENGE}<p>Just a moment...</p>`.padEnd(length, ' text'),
      });
    expect(answer(15_000)).toBe(true);
    expect(answer(15_001)).toBe(false);
    // A refusal is no page of the site, whatever its length.
    expect(answer(40_000, 403)).toBe(true);
  });

  it('tells the page report, and keeps the score of the page as it was', async () => {
    site(html(403, '<h1>403 Forbidden</h1>'));
    const plain = await page();
    hostCache.clear();
    site(html(403, CHALLENGE));
    const unread = await page();

    expect(unread.robotsAnalysis.message).toBe(
      'Bot protection answered instead of your robots.txt, so AI crawler access could not be verified.',
    );
    expect(unread.robotsAnalysis.recommendation).toContain('/robots.txt');
    expect(unread.overallScore).toBe(plain.overallScore);
    expect([...uncheckedReportRules({ crawlability_analysis: unread })]).toEqual([
      'crawl.robots.ai_blocked',
    ]);
    expect([...uncheckedReportRules({ crawlability_analysis: plain })]).toEqual([]);
  });

  it('gives no answer on AI usage preferences', async () => {
    site(html(403, CHALLENGE));
    expect((await detectAiUsagePreferences(new URL(PAGE))).status).toBe('unknown');
  });

  it('keeps the sitemap result as it was, because a score reads it', async () => {
    vi.mocked(fetchWithTimeout).mockImplementation(async () => html(403, CHALLENGE)());
    const read = await fetchSitemap('example.com', 'https://example.com/sitemap.xml');
    expect(read.status).toBe('not_found');
  });
});

describe('llms.txt that gives no answer', () => {
  const siteWithLlms = (llms: () => Response) =>
    vi
      .mocked(fetchWithTimeout)
      .mockImplementation(async (url) =>
        String(url).endsWith('/llms.txt') ? llms() : new Response('', { status: 404 }),
      );
  const scan = async (llms: () => Response) => {
    hostCache.clear();
    siteWithLlms(llms);
    const report = await page();
    return { ...report.llmTxtAnalysis, overallScore: report.overallScore };
  };
  const timeout = () => {
    throw new Error('Request timeout after 8000ms');
  };
  const NO_ANSWER: Array<[string, () => Response, RegExp]> = [
    ...PROTECTED.map(([name, answer]): [string, () => Response, RegExp] => [
      name,
      answer,
      /^Bot protection answered instead of your llms\.txt, so we could not check it\.$/,
    ]),
    ['a 429', html(429, ''), /^llms\.txt answered HTTP 429, so we could not check it\.$/],
    ['a 503', html(503, ''), /^llms\.txt answered HTTP 503, so we could not check it\.$/],
    ['a timeout', timeout, /^Could not reach \/llms\.txt/],
  ];

  it.each(NO_ANSWER)(
    'is not checked after %s, and the score is not lower',
    async (_n, llms, says) => {
      const absent = await scan(html(404, ''));
      const unknown = await scan(llms);
      expect(unknown).toMatchObject({ status: 'Warn', isPresent: false, checked: false });
      expect(unknown.message).toMatch(says);
      expect(unknown.recommendation).toContain('/llms.txt');
      expect(unknown.recommendation).not.toMatch(/publish/i);
      expect(unknown.overallScore).toBeGreaterThanOrEqual(absent.overallScore);
      // The next page of the site asks again.
      expect(hostCache.get('example.com', 'llms.txt')).toBeNull();
    },
  );

  it.each(NO_FILE)('is no file after %s', async (_n, llms) => {
    const absent = await scan(llms);
    expect(absent).toMatchObject({ checked: true, isPresent: false });
    expect(absent.message).toMatch(/^No llms\.txt file found/);
  });

  it('asks a second time after a server error', async () => {
    const answers = [html(503, ''), () => new Response('# Example\n\n> We sell bikes.')];
    expect(await scan(() => answers.shift()!())).toMatchObject({ isPresent: true });
  });
});
