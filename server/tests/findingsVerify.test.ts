import { describe, it, expect, vi, afterEach } from 'vitest';

const { mockFetchWithTimeout } = vi.hoisted(() => ({ mockFetchWithTimeout: vi.fn() }));
vi.mock('../utils/fetchWithTimeout', () => ({ fetchWithTimeout: mockFetchWithTimeout }));

import {
  defaultFetcher,
  verifyFindings,
  type ResourceFetcher,
} from '../services/findings/verifyService';
import { projectChecklist, projectFixPlan } from '../services/findings/project';
import { AI_SEARCH_BOTS, AI_TRAINING_BOTS } from '@shared/siteChecks';
import { evaluateBlockedAiBots } from '../services/crawlabilityAnalysis';
import { computeContentHash } from '../workers/analysis/contentHash';
import type { ChecklistItem } from '@shared/fixChecklist';
import type { Finding } from '@shared/findings/contract';
import { COSTLY_RULE, largeRobotsTxt, longPaths } from './helpers/eventLoopBlock';

const PAGE = 'https://example.com/pricing';

function findingsFrom(items: ChecklistItem[]): Finding[] {
  return projectChecklist(items, { url: PAGE, scope: 'full' });
}

const robotsItem: ChecklistItem = {
  severity: 'high',
  category: 'crawlability',
  metric: 'AI Access Rules',
  problem: 'OAI-SearchBot is blocked in robots.txt.',
  fix: 'Allow AI crawlers.',
};

const headingsItem: ChecklistItem = {
  severity: 'medium',
  category: 'content',
  metric: 'Heading Structure',
  problem: 'Found 2 H1 tags.',
  fix: 'Use exactly one H1.',
};

const cohesionItem: ChecklistItem = {
  severity: 'medium',
  category: 'content',
  metric: 'Topic Focus',
  problem: 'Topic coherence is 6/10.',
  fix: 'Keep sections on topic.',
};

/** A fetcher that serves canned bodies and records what was asked for. */
function fetcher(bodies: Record<string, { status?: number; body: string }>) {
  const calls: string[] = [];
  const fn = vi.fn(async (url: string) => {
    calls.push(url);
    const hit = bodies[url];
    if (!hit) return { status: 404, finalUrl: url, body: '' };
    return { status: hit.status ?? 200, finalUrl: url, body: hit.body };
  });
  return Object.assign(fn, { calls });
}

describe('verifyFindings', () => {
  it('marks a finding verified when every assertion passes', async () => {
    const fetchResource = fetcher({
      'https://example.com/robots.txt': { body: 'User-agent: *\nAllow: /' },
    });

    const [result] = await verifyFindings(findingsFrom([robotsItem]), { fetchResource });

    expect(result.status).toBe('verified');
    expect(result.ruleId).toBe('crawl.robots.ai_blocked');
    expect(result.checks.every((c) => c.passed)).toBe(true);
  });

  it('gives the answer of the report for a file with 1,250 wildcard rules', async () => {
    const robots = `${largeRobotsTxt(1_250)}\nDisallow: /a`;
    const [path] = longPaths(1);
    const { blockedAgents } = await evaluateBlockedAiBots(robots, path);
    expect(blockedAgents).toContain('GPTBot');
    const fetchResource = fetcher({ 'https://example.com/robots.txt': { body: robots } });
    const findings = projectChecklist([robotsItem], {
      url: `https://example.com${path}`,
      scope: 'full',
    });

    const [result] = await verifyFindings(findings, { fetchResource });

    expect(result.status).toBe('still_failing');
    expect(result.checks.every((c) => c.detail.includes('still blocks'))).toBe(true);
  });

  describe('checks the bots that the finding is about', () => {
    const verifyWith = async (findings: Finding[], robots: string) => {
      const fetchResource = fetcher({ 'https://example.com/robots.txt': { body: robots } });
      return (await verifyFindings(findings, { fetchResource }))[0].status;
    };
    const pageItem = (names: string) => ({
      ...robotsItem,
      problem: `1 of 6 AI agents we check is blocked in robots.txt: ${names}.`,
    });
    const siteAction = {
      id: 'issue-ai-access-rules',
      source: 'issue' as const,
      title: 'Fix AI Access Rules (4 pages)',
      metric: 'AI Access Rules',
      severity: 'high' as const,
      impactTier: 'medium' as const,
      category: 'crawlability' as const,
      affectedPageCount: 4,
      confidence: 'exact' as const,
      problem: '1 of 6 AI agents we check is blocked in robots.txt: ChatGPT-User.',
      fix: 'Allow AI crawlers.',
      verifyUrls: [PAGE, 'https://example.com/docs/a'],
    };
    const site = () => projectFixPlan([siteAction], { origin: 'https://example.com' });
    const block = (bot: string, path = '/') => `User-agent: ${bot}\nDisallow: ${path}`;

    it.each([...AI_SEARCH_BOTS])(
      'a page that still blocks only %s is not verified',
      async (bot) => {
        expect(await verifyWith(findingsFrom([pageItem(bot)]), block(bot))).toBe('still_failing');
      },
    );

    it('a page that blocks a training crawler only is verified, as the report passes it', async () => {
      const findings = findingsFrom([pageItem('ChatGPT-User')]);
      expect(await verifyWith(findings, block('GPTBot'))).toBe('verified');
    });

    it.each([...AI_SEARCH_BOTS])(
      'a site that still blocks only %s is not verified',
      async (bot) => {
        expect(await verifyWith(site(), block(bot))).toBe('still_failing');
      },
    );

    // The owner blocks GPTBot on purpose and OAI-SearchBot by mistake. After the
    // correct fix, no check may ask an agent to remove the training block.
    it.each([...AI_TRAINING_BOTS])('a site that blocks only %s is verified', async (bot) => {
      const fetchResource = fetcher({ 'https://example.com/robots.txt': { body: block(bot) } });
      const [result] = await verifyFindings(site(), { fetchResource });
      expect(result.status).toBe('verified');
      expect(result.checks.map((c) => c.detail).join()).not.toContain(bot);
      const [{ verify }] = site();
      expect(JSON.stringify(verify)).not.toContain(bot);
    });

    it('a site that still blocks its second page is not verified', async () => {
      expect(await verifyWith(site(), block('ChatGPT-User', '/docs/'))).toBe('still_failing');
      expect(await verifyWith(site(), 'User-agent: *\nAllow: /')).toBe('verified');
    });
  });

  describe('a robots.txt finding of a site', () => {
    const action = (id: string, paths: string[]) => ({
      id,
      source: 'issue' as const,
      title: 'Fix AI Access Rules',
      metric: 'AI Access Rules',
      severity: 'high' as const,
      impactTier: 'medium' as const,
      category: 'crawlability' as const,
      affectedPageCount: paths.length,
      confidence: 'exact' as const,
      problem: 'ChatGPT-User is blocked in robots.txt.',
      fix: 'Allow it.',
      verifyUrls: paths.map((path) => new URL(path, 'https://example.com').href),
    });
    const project = (...actions: ReturnType<typeof action>[]) =>
      projectFixPlan(actions, { origin: 'https://example.com' });
    const PATHS = ['/a', '/b', '/c', '/d'];
    const robots = (body: string, host = 'example.com') => ({
      [`https://${host}/robots.txt`]: { body },
    });

    it('is not verified when 3 of its 4 pages are fixed', async () => {
      const fetchResource = fetcher(robots('User-agent: *\nDisallow: /d'));
      const [result] = await verifyFindings(project(action('issue-ai-access-rules', PATHS)), {
        fetchResource,
      });
      expect(result.status).toBe('still_failing');
      expect(result.checks.find((c) => c.detail.includes('ChatGPT-User'))?.detail).toBe(
        'robots.txt still blocks ChatGPT-User on 1 of 4 pages, for example /d.',
      );
      expect(fetchResource.calls).toEqual(['https://example.com/robots.txt']);
    });

    it('checks all pages of the run, also for the finding that names no page', async () => {
      const both = project(action('issue-ai-access-rules', ['/a']), action('check-ai-access', []));
      const sitePages = ['https://example.com/a', 'https://example.com/private'];
      const verify = async (body: string) =>
        (await verifyFindings(both, { fetchResource: fetcher(robots(body)), sitePages })).map(
          (r) => r.status,
        );
      expect(await verify('User-agent: PerplexityBot\nDisallow: /private')).toEqual([
        'still_failing',
        'still_failing',
      ]);
      expect(await verify('User-agent: *\nAllow: /')).toEqual(['verified', 'verified']);
    });

    it('reads one file for each host, and one host without an answer proves nothing', async () => {
      const [finding] = project(
        action('issue-ai-access-rules', ['/a', '/b', 'https://shop.example.com/c']),
      );
      const open = robots('User-agent: *\nAllow: /');
      const shop = 'https://shop.example.com/robots.txt';
      const verify = async (bodies: Parameters<typeof fetcher>[0]) => {
        const fetchResource = fetcher({ ...open, ...bodies });
        const [result] = await verifyFindings([finding], { fetchResource });
        expect(fetchResource.calls.sort()).toEqual(['https://example.com/robots.txt', shop]);
        return result.status;
      };
      expect(await verify(robots('User-agent: *\nAllow: /', 'shop.example.com'))).toBe('verified');
      expect(await verify(robots('User-agent: *\nDisallow: /', 'shop.example.com'))).toBe(
        'still_failing',
      );
      expect(await verify({ [shop]: { status: 503, body: '' } })).toBe('unverifiable');
    });

    it('asks the host of the finding, not the host of another finding', async () => {
      const fetchResource = fetcher(robots('User-agent: *\nAllow: /'));
      const other = projectChecklist([headingsItem], { url: 'https://other.com/x', scope: 'full' });
      await verifyFindings([...other, ...findingsFrom([robotsItem])], { fetchResource });
      expect(fetchResource.calls).toContain('https://example.com/robots.txt');
    });
  });

  describe('an llms.txt finding', () => {
    const finding = () =>
      projectFixPlan(
        [
          {
            id: 'check-llms-txt-conformance',
            source: 'site_check',
            title: 'Fix the structure of your llms.txt',
            metric: 'LLMs.txt',
            severity: 'high',
            impactTier: 'high',
            category: 'discovery',
            affectedPageCount: 0,
            confidence: 'exact',
            problem: 'No title.',
            fix: 'Add a title.',
            verifyUrls: ['https://example.com/llms.txt'],
          },
        ],
        { origin: 'https://example.com' },
      );

    it.each([
      ['unverifiable', 'bot protection', { status: 403, botProtection: true }],
      ['unverifiable', 'a server error', { status: 503 }],
      ['unverifiable', 'a rate limit', { status: 429 }],
      ['still_failing', 'no file', { status: 404 }],
    ])('is %s after %s, as in the scan', async (status, _name, answer) => {
      const fetchResource = async (url: string) => ({ finalUrl: url, body: 'x', ...answer });
      expect((await verifyFindings(finding(), { fetchResource }))[0].status).toBe(status);
    });
  });

  it('says that it cannot tell when the robots.txt rules take too long to check', async () => {
    const body = `${COSTLY_RULE.robotsTxt}\n\nUser-agent: GPTBot\nAllow: /`;
    const fetchResource = fetcher({ 'https://example.com/robots.txt': { body } });
    const url = `https://example.com${COSTLY_RULE.path}`;
    const findings = projectChecklist([robotsItem], { url, scope: 'full' });

    const [result] = await verifyFindings(findings, { fetchResource });

    expect(result.status).toBe('unverifiable');
    expect(result.reason).toContain('takes too long to check');
  });

  it('marks a finding still failing and says which check failed', async () => {
    const fetchResource = fetcher({
      'https://example.com/robots.txt': { body: 'User-agent: OAI-SearchBot\nDisallow: /' },
    });

    const [result] = await verifyFindings(findingsFrom([robotsItem]), { fetchResource });

    expect(result.status).toBe('still_failing');
    expect(result.checks.some((c) => !c.passed && c.detail.includes('OAI-SearchBot'))).toBe(true);
  });

  it('fetches each resource once even when several findings need it', async () => {
    const fetchResource = fetcher({
      'https://example.com/robots.txt': { body: 'User-agent: *\nAllow: /' },
      [PAGE]: { body: '<html><body><h1>One</h1></body></html>' },
    });

    const results = await verifyFindings(findingsFrom([robotsItem, headingsItem]), {
      fetchResource,
    });

    expect(results).toHaveLength(2);
    expect(results.every((r) => r.status === 'verified')).toBe(true);
    expect(fetchResource.calls.filter((u) => u === PAGE)).toHaveLength(1);
  });

  it('does not claim a scored finding is fixed when nothing has scored the new page', async () => {
    const fetchResource = fetcher({ [PAGE]: { body: '<html><body>changed</body></html>' } });

    const [result] = await verifyFindings(findingsFrom([cohesionItem]), {
      fetchResource,
      baselineHash: 'a-different-hash',
    });

    expect(result.status).toBe('unverifiable');
    expect(result.reason).toMatch(/analyze_website/i);
  });

  it('says a scored finding still fails when the page has not changed', async () => {
    // The cheap, certain half of rescore: identical content cannot have a
    // different score, so no model is needed to answer this.
    const html = '<html><body><h1>Untouched</h1></body></html>';
    const fetchResource = fetcher({ [PAGE]: { body: html } });

    const [result] = await verifyFindings(findingsFrom([cohesionItem]), {
      fetchResource,
      baselineHash: computeContentHash(html),
    });

    expect(result.status).toBe('still_failing');
    expect(result.reason).toMatch(/has not changed/i);
  });

  it('ignores noise that does not change what a reader sees', async () => {
    // A different nonce is not an edit. Treating it as one would tell an agent
    // its untouched page had changed.
    const before = '<html><body><h1>Hi</h1><script nonce="a1">x()</script></body></html>';
    const after = '<html><body><h1>Hi</h1><script nonce="b2">x()</script></body></html>';
    const fetchResource = fetcher({ [PAGE]: { body: after } });

    const [result] = await verifyFindings(findingsFrom([cohesionItem]), {
      fetchResource,
      baselineHash: computeContentHash(before),
    });

    expect(result.status).toBe('still_failing');
  });

  it('reuses a score somebody already paid for, rather than asking again', async () => {
    const html = '<html><body><h1>Rewritten, properly this time</h1></body></html>';
    const fetchResource = fetcher({ [PAGE]: { body: html } });
    const lookupScoredContent = vi.fn(async () => new Set<string>()); // nothing still failing

    const [result] = await verifyFindings(findingsFrom([cohesionItem]), {
      fetchResource,
      baselineHash: 'the-old-hash',
      lookupScoredContent,
    });

    expect(result.status).toBe('verified');
    // Looked up by the hash of what was actually fetched, not the old one.
    expect(lookupScoredContent).toHaveBeenCalledWith(PAGE, computeContentHash(html));
  });

  it('still fails when the rescored content has the same problem', async () => {
    const html = '<html><body><h1>Reworded, same problem</h1></body></html>';
    const fetchResource = fetcher({ [PAGE]: { body: html } });

    const [result] = await verifyFindings(findingsFrom([cohesionItem]), {
      fetchResource,
      baselineHash: 'the-old-hash',
      lookupScoredContent: async () => new Set(['content.cohesion.low']),
    });

    expect(result.status).toBe('still_failing');
  });

  it('will not read an error page as a changed page', async () => {
    // The fetcher answers 404 with an empty body. Hashing that would say the
    // content changed, and a cache hit on it could then call a finding fixed
    // on the strength of a missing page.
    const fetchResource = fetcher({});

    const [result] = await verifyFindings(findingsFrom([cohesionItem]), {
      fetchResource,
      baselineHash: 'the-old-hash',
      lookupScoredContent: async () => new Set<string>(),
    });

    expect(result.status).toBe('unverifiable');
    expect(result.reason).toMatch(/404/);
  });

  it('treats an unreachable site as unproven, never as fixed', async () => {
    const fetchResource = vi.fn(async () => {
      throw new Error('ECONNREFUSED');
    }) as unknown as ResourceFetcher;

    const [result] = await verifyFindings(findingsFrom([robotsItem]), { fetchResource });

    expect(result.status).toBe('unverifiable');
    expect(result.checks.every((c) => !c.passed)).toBe(true);
  });

  it('stops before fetching an unreasonable number of resources', async () => {
    const findings = Array.from({ length: 30 }, (_, i) => {
      const [finding] = projectChecklist([headingsItem], { url: `${PAGE}/${i}`, scope: 'full' });
      return finding;
    });
    const fetchResource = fetcher({});

    const results = await verifyFindings(findings, { fetchResource, maxResources: 10 });

    expect(fetchResource.calls.length).toBeLessThanOrEqual(10);
    expect(results.filter((r) => r.status === 'unverifiable').length).toBeGreaterThan(0);
    expect(results).toHaveLength(findings.length);
  });

  it('records when the verification ran', async () => {
    const fetchResource = fetcher({
      'https://example.com/robots.txt': { body: 'User-agent: *\nAllow: /' },
    });

    const [result] = await verifyFindings(findingsFrom([robotsItem]), { fetchResource });

    expect(new Date(result.verifiedAt).getTime()).toBeGreaterThan(Date.now() - 60_000);
  });
});

describe('defaultFetcher', () => {
  const URL_ = 'https://example.com/robots.txt';
  const CAP = 2 * 1024 * 1024;

  afterEach(() => {
    vi.useRealTimers();
    mockFetchWithTimeout.mockReset();
  });

  /** A body served in chunks, `chunks` times (Infinity never ends), recording a cancel. */
  function streamed(chunk: Uint8Array, chunks: number) {
    const state = { cancelled: false, sent: 0 };
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (state.sent >= chunks) {
          controller.close();
          return;
        }
        state.sent++;
        controller.enqueue(chunk);
      },
      cancel() {
        state.cancelled = true;
      },
    });
    return { response: new Response(stream, { status: 200 }), state };
  }

  it('goes through the SSRF-guarded fetch helper with its timeout', async () => {
    mockFetchWithTimeout.mockResolvedValue(new Response('User-agent: *', { status: 200 }));
    const fetched = await defaultFetcher(URL_);
    expect(mockFetchWithTimeout).toHaveBeenCalledWith(URL_, expect.any(Object), 8_000);
    expect(fetched).toEqual({
      status: 200,
      finalUrl: URL_,
      body: 'User-agent: *',
      truncated: false,
    });
  });

  it('decodes UTF-8 split across chunks', async () => {
    const bytes = new TextEncoder().encode('# café');
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(bytes.subarray(0, bytes.length - 1));
        controller.enqueue(bytes.subarray(bytes.length - 1));
        controller.close();
      },
    });
    mockFetchWithTimeout.mockResolvedValue(new Response(stream, { status: 200 }));
    expect((await defaultFetcher(URL_)).body).toBe('# café');
  });

  it('stops reading at the size cap and cancels the rest of the body', async () => {
    const { response, state } = streamed(new Uint8Array(64 * 1024).fill(0x61), Infinity);
    mockFetchWithTimeout.mockResolvedValue(response);

    const fetched = await defaultFetcher(URL_);

    expect(fetched.truncated).toBe(true);
    expect(fetched.body.length).toBeLessThanOrEqual(CAP);
    expect(fetched.body.length).toBe(CAP);
    expect(state.cancelled).toBe(true);
    expect(state.sent).toBeLessThan(40);
  });

  it('does not flag a body that ends exactly at the cap', async () => {
    const { response } = streamed(new Uint8Array(1024 * 1024).fill(0x61), 2);
    mockFetchWithTimeout.mockResolvedValue(response);
    const fetched = await defaultFetcher(URL_);
    expect(fetched.truncated).toBe(false);
    expect(fetched.body.length).toBe(CAP);
  });

  it('gives up on a body that never finishes, measured from the start of the call', async () => {
    vi.useFakeTimers();
    const state = { cancelled: false };
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('User-agent: *\n'));
      },
      cancel() {
        state.cancelled = true;
      },
    });
    mockFetchWithTimeout.mockImplementation(async () => {
      // Headers took most of the budget.
      await new Promise((resolve) => setTimeout(resolve, 7_000));
      return new Response(stream, { status: 200 });
    });

    const pending = defaultFetcher(URL_);
    const outcome = pending.then(
      () => 'resolved',
      (error: Error) => error.message,
    );
    await vi.advanceTimersByTimeAsync(7_000);
    await vi.advanceTimersByTimeAsync(1_001);

    expect(await outcome).toMatch(/timeout/i);
    expect(state.cancelled).toBe(true);
  });
});

describe('verifyFindings fetch pacing', () => {
  const pages = Array.from({ length: 10 }, (_, i) => `https://example.com/p${i}`);
  const findingsForPages = () =>
    pages.flatMap((url) => projectChecklist([headingsItem], { url, scope: 'full' }));

  it('fetches several resources at once, but not all of them', async () => {
    let inFlight = 0;
    let peak = 0;
    const fetchResource: ResourceFetcher = async (url) => {
      inFlight += 1;
      peak = Math.max(peak, inFlight);
      await new Promise((resolve) => setTimeout(resolve, 20));
      inFlight -= 1;
      return { status: 200, finalUrl: url, body: '<html><body><h1>One</h1></body></html>' };
    };

    const results = await verifyFindings(findingsForPages(), { fetchResource });

    expect(results).toHaveLength(10);
    expect(peak).toBeGreaterThan(1);
    expect(peak).toBeLessThanOrEqual(6);
  });

  it('stops starting fetches once the budget is spent, and says what it could not prove', async () => {
    const fetchResource = fetcher({});

    const results = await verifyFindings(findingsForPages(), { fetchResource, budgetMs: 0 });

    expect(fetchResource).not.toHaveBeenCalled();
    expect(results.every((r) => r.status === 'unverifiable')).toBe(true);
  });
});
