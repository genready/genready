import { randomUUID } from 'node:crypto';
import { describe, it, expect } from 'vitest';
// The client of the GitHub Action, with a fake fetch and a fake clock.
import { checkDomain, checkUrl } from '../../integrations/github-action/api.js';
import { analyzeBodySchema } from '../routes/analyzeBody';
import { crawlerRefused, formatErrorMessage } from '../workers/analysis/errorDetection';

const API = 'https://genready.ai/api/v1';
const ID = '22222222-2222-4222-8222-222222222222';

type Answer = { status: number; body: unknown; headers?: Record<string, string> } | Error;
const ok = (data: unknown, status = 200): Answer => ({ status, body: { data } });
const refused = (status: number, code: string, message: string): Answer => ({
  status,
  body: { error: { code, message } },
});

const finding = {
  ruleId: 'crawl.robots.ai_blocked',
  severity: 'high',
  determinism: 'deterministic',
  state: { status: 'regressed' },
};
const accepted = ok(
  { reportId: ID, status: 'queued', statusUrl: `/api/v1/reports/${ID}/status` },
  202,
);
const running = ok({ reportId: ID, status: 'analyzing' });
const completed = ok({ reportId: ID, status: 'completed' });
const report = (over: object = {}) =>
  ok({ reportId: ID, status: 'completed', findings: [finding], locked: [], ...over });

/** Each path answers from its own list. The last answer of a list repeats. */
function fakeApi(answers: {
  analyze?: Answer[];
  status?: Answer[];
  report?: Answer[];
  plan?: Answer[];
}) {
  let time = 0;
  const calls: { method: string; path: string; body?: string; redirect?: string; at: number }[] =
    [];
  const next = (list?: Answer[]) => (list && list.length > 1 ? list.shift() : list?.[0]);

  const fetch = async (
    address: string,
    init: { method: string; body?: string; redirect?: string },
  ) => {
    const path = address.replace(API, '');
    calls.push({ method: init.method, path, body: init.body, redirect: init.redirect, at: time });
    const kind = path.endsWith('/analyze')
      ? 'analyze'
      : path.endsWith('/status')
        ? 'status'
        : path.endsWith('/fix-plan')
          ? 'plan'
          : 'report';
    const answer = next(answers[kind]);
    if (!answer) throw new Error(`no answer for ${path}`);
    if (answer instanceof Error) throw answer;
    const text = typeof answer.body === 'string' ? answer.body : JSON.stringify(answer.body);
    return new Response(text, { status: answer.status, headers: answer.headers });
  };
  const deps = {
    apiUrl: API,
    apiKey: randomUUID(),
    failOn: 'regressed',
    fetch,
    now: () => time,
    sleep: async (ms: number) => void (time += ms),
  };
  return {
    calls,
    elapsed: () => time,
    checkUrl: (over = {}) => checkUrl({ ...deps, url: 'https://example.com/', ...over }),
    checkDomain: (over = {}) => checkDomain({ ...deps, domainId: 'd-1', ...over }),
  };
}

describe('checkUrl', () => {
  it('sends a body that the real API reads as a request to wait', async () => {
    const api = fakeApi({ analyze: [report()], report: [report()] });
    await api.checkUrl();

    const sent = JSON.parse(api.calls[0].body ?? '');
    expect(analyzeBodySchema.parse(sent)).toEqual({
      url: 'https://example.com/',
      scope: 'full',
      waitForCompletion: true,
    });
    // The documented place, not the one kept for version 1.
    expect(sent.options).toEqual({ waitForCompletion: true });
  });

  // A server from before this fix leaves the state out of the first answer.
  it('reads the report after a 200, because that answer can lack the state', async () => {
    const withoutState = { ...finding, state: undefined };
    const api = fakeApi({ analyze: [report({ findings: [withoutState] })], report: [report()] });

    expect((await api.checkUrl()).findings).toEqual([finding]);
    expect(api.calls.map((c) => c.path)).toEqual(['/analyze', `/reports/${ID}`]);
  });

  it('asks every 5 seconds after a 202, then reads the report', async () => {
    const api = fakeApi({
      analyze: [accepted],
      status: [running, running, completed],
      report: [report()],
    });

    expect((await api.checkUrl()).findings).toEqual([finding]);
    expect(api.calls.slice(1).map((c) => [c.path, c.at])).toEqual([
      [`/reports/${ID}/status`, 5000],
      [`/reports/${ID}/status`, 10000],
      [`/reports/${ID}/status`, 15000],
      [`/reports/${ID}`, 15000],
    ]);
  });

  it('goes on waiting when a question fails for a moment', async () => {
    const api = fakeApi({
      analyze: [accepted],
      status: [new TypeError('fetch failed'), { status: 502, body: '<html>' }, completed],
      report: [refused(429, 'RATE_LIMITED', 'Too many requests'), report()],
    });

    expect((await api.checkUrl()).findings).toEqual([finding]);
  });

  it.each([
    ['failed', 'ANALYSIS_FAILED', 'The site refused our crawler.'],
    ['cancelled', 'ANALYSIS_CANCELLED', 'This analysis was cancelled.'],
  ])('gives the reason when the scan %s', async (status, code, reason) => {
    const api = fakeApi({
      analyze: [accepted],
      status: [running, ok({ status })],
      report: [refused(422, code, reason)],
    });

    await expect(api.checkUrl()).rejects.toMatchObject({
      message: expect.stringContaining(reason),
      setup: false,
    });
  });

  it('gives the reason when the first answer is a failed scan, without the list of tips', async () => {
    const api = fakeApi({
      analyze: [refused(500, 'ANALYSIS_FAILED', 'The site is down.\n\nWhat you can try:\n- wait')],
    });

    const error = await api.checkUrl().catch((err: Error) => err);
    expect(error).toMatchObject({ setup: false });
    expect((error as Error).message).toContain('could not scan the page: The site is down.');
    expect((error as Error).message).not.toContain('What you can try');
  });

  it('stops after 5 minutes and never calls an unfinished scan a result', async () => {
    const api = fakeApi({ analyze: [accepted], status: [running] });

    await expect(api.checkUrl()).rejects.toMatchObject({
      message: expect.stringContaining('not complete after 5 minutes'),
      setup: false,
    });
    expect(api.elapsed()).toBeLessThanOrEqual(5 * 60_000);
    expect(api.elapsed()).toBeGreaterThan(4.5 * 60_000);
  });

  it('says what the last answer was when the time is over', async () => {
    const api = fakeApi({ analyze: [accepted], status: [new TypeError('fetch failed')] });
    await expect(api.checkUrl()).rejects.toThrow(/5 minutes.*did not answer/);
  });

  it('refuses a report whose findings the plan does not include', async () => {
    const free = report({ findings: null, locked: ['recommendations', 'fixChecklist'] });
    const api = fakeApi({ analyze: [free], report: [free] });

    await expect(api.checkUrl()).rejects.toMatchObject({
      message: expect.stringContaining('plan'),
      setup: true,
    });
  });

  it.each([[undefined], [null], [{}]])('refuses a report with findings: %s', async (findings) => {
    const api = fakeApi({
      analyze: [accepted],
      status: [completed],
      report: [report({ findings })],
    });
    await expect(api.checkUrl()).rejects.toThrow('no list of findings');
  });

  it.each([
    ['a page of another server', { status: 200, body: '<html>hello</html>' }],
    ['an answer without a report', ok({})],
  ])('refuses %s', async (_name, answer) => {
    const api = fakeApi({ analyze: [answer] });
    await expect(api.checkUrl()).rejects.toMatchObject({ setup: true });
  });

  describe('when the answer does not say what came back', () => {
    const { ruleId, severity, determinism } = finding;
    const unknown = { ruleId, severity, determinism };

    it('reads the report again', async () => {
      const api = fakeApi({
        analyze: [report()],
        report: [report({ findings: [unknown] }), report()],
      });
      expect((await api.checkUrl()).findings).toEqual([finding]);
    });

    // The comparison with the earlier scans failed: a problem that this scan
    // sees cannot still be "confirmed fixed".
    it('reads the report again also when the state is the one from before the scan', async () => {
      const old = { ...finding, state: { status: 'verified' } };
      const api = fakeApi({
        analyze: [report()],
        report: [report({ findings: [old] }), report()],
      });
      expect((await api.checkUrl()).findings).toEqual([finding]);
    });

    it('stops after 3 reads, and gate.js judges what is known', async () => {
      const api = fakeApi({ analyze: [report()], report: [report({ findings: [unknown] })] });
      expect((await api.checkUrl()).findings).toEqual([unknown]);
      expect(api.calls).toHaveLength(4);
    });

    it('does not need it for fail-on: high', async () => {
      const api = fakeApi({ analyze: [report()], report: [report({ findings: [unknown] })] });
      await api.checkUrl({ failOn: 'high' });
      expect(api.calls).toHaveLength(2);
    });
  });

  it.each([
    [401, 'UNAUTHORIZED', 'Check the secret'],
    [402, 'CREDITS_EXHAUSTED', 'Out of API credits'],
    [403, 'FORBIDDEN', 'scope'],
    [400, 'INVALID_URL', 'message of the server'],
  ])('explains a %i as a problem of the setup', async (status, code, text) => {
    const api = fakeApi({ analyze: [refused(status, code, 'message of the server')] });
    await expect(api.checkUrl()).rejects.toMatchObject({
      message: expect.stringContaining(text),
      setup: true,
    });
  });

  it('does not start a second scan when the first request fails', async () => {
    const api = fakeApi({ analyze: [new TypeError('fetch failed')] });
    await expect(api.checkUrl()).rejects.toMatchObject({ setup: false });
    expect(api.calls).toHaveLength(1);
  });

  // No scan started and no credit was used.
  describe('after a 429 on the first request', () => {
    const limited = (after?: string): Answer => ({
      status: 429,
      body: { error: { code: 'RATE_LIMITED', message: 'Too many requests.' } },
      headers: after ? { 'Retry-After': after } : {},
    });

    it('waits as long as the server says, at most 3 times', async () => {
      const api = fakeApi({
        analyze: [limited('60'), limited('10'), limited('1'), report()],
        report: [report()],
      });
      expect((await api.checkUrl()).findings).toEqual([finding]);
      expect(api.calls.map((c) => c.at)).toEqual([0, 60_000, 70_000, 71_000, 71_000]);
    });

    it.each([
      ['a fourth 429', '1', 4],
      ['a wait of more than 60 seconds', '61', 1],
      ['a 429 without a time', undefined, 1],
    ])('gives up after %s', async (_name, after, requests) => {
      const api = fakeApi({ analyze: [limited(after)] });
      await expect(api.checkUrl()).rejects.toMatchObject({
        message: 'Too many requests.',
        setup: false,
      });
      expect(api.calls).toHaveLength(requests);
    });
  });

  // Before 0.1.3 the first answer had no aiView, and it could be the one of the
  // scan before.
  it.each([
    ['an older server', ok({ reportId: ID, findings: [] }), true],
    ['this version', ok({ reportId: ID, findings: [], aiView: {} }), false],
    ['a server that does not say it', accepted, false],
  ])('knows an older copy by its first answer: %s', async (_name, first, isOldServer) => {
    const api = fakeApi({ analyze: [first], status: [completed], report: [report()] });
    expect((await api.checkUrl()).isOldServer).toBe(isOldServer);
  });

  // The text that the worker stores for a site that refused our crawler.
  describe('a scan that the site refused', () => {
    const { errorMessage, errorDetails } = crawlerRefused({
      status: 403,
      requestedUrl: 'https://example.com/',
      finalUrl: 'https://example.com/',
      isSignedIn: true,
    });
    const stored = formatErrorMessage(errorMessage, errorDetails);

    it.each([
      ['in the first answer', { analyze: [refused(500, 'ANALYSIS_FAILED', stored)] }],
      [
        'after a wait',
        {
          analyze: [accepted],
          status: [ok({ reportId: ID, status: 'failed' })],
          report: [refused(422, 'ANALYSIS_FAILED', stored)],
        },
      ],
    ])('gives the reason and what the owner can do: %s', async (_name, answers) => {
      await expect(fakeApi(answers).checkUrl()).rejects.toMatchObject({
        message: `GenReady could not scan the page: ${errorMessage} This is not a regression, but nothing was checked.`,
        setup: false,
      });
      expect(errorMessage).toMatch(/refused our crawler.*403.*add it to your sites/);
    });
  });

  it('does not follow a redirect, and says where it goes', async () => {
    const location = 'https://other.example.com/api/v1/analyze?key=1';
    const api = fakeApi({ analyze: [{ status: 308, body: '', headers: { location } }] });

    await expect(api.checkUrl()).rejects.toMatchObject({
      message: expect.stringMatching(/redirects to https:\/\/other\.example\.com\. /),
      setup: true,
    });
    expect(api.calls).toHaveLength(1);
    expect(api.calls[0].redirect).toBe('manual');
  });

  // The text of a fetch error can hold the header, and so the key.
  it('never repeats the text of an unknown error', async () => {
    const error = new TypeError('Headers.append: "Bearer secret" is an invalid header value.');
    const api = fakeApi({ analyze: [error] });
    await expect(api.checkUrl()).rejects.toThrow(/^GenReady did not answer\.$/);
  });

  it.each([
    [Object.assign(new TypeError('x'), { cause: { code: 'ENOTFOUND' } }), '(ENOTFOUND)'],
    [Object.assign(new Error('x'), { name: 'TimeoutError' }), 'in time'],
  ])('gives the known reason of a failed request', async (error, text) => {
    const api = fakeApi({ analyze: [error] });
    await expect(api.checkUrl()).rejects.toThrow(text);
  });

  it('cleans every answer before it uses it', async () => {
    const api = fakeApi({ analyze: [refused(400, 'X', 'Bad key secret-1')] });
    const hide = (text: string) => text.replaceAll('secret-1', '***');
    await expect(api.checkUrl({ hide })).rejects.toThrow('Bad key ***');
  });
});

describe('checkDomain', () => {
  it('reads the plan of the site and starts no scan', async () => {
    const api = fakeApi({ plan: [ok({ findings: [finding] })] });

    expect((await api.checkDomain()).findings).toEqual([finding]);
    expect(api.calls.map((c) => [c.method, c.path])).toEqual([['GET', '/domains/d-1/fix-plan']]);
  });

  it('refuses a plan without a list of findings', async () => {
    const api = fakeApi({ plan: [ok({})] });
    await expect(api.checkDomain()).rejects.toThrow('no list of findings');
  });

  it('gives the reason when there is no finished site analysis', async () => {
    const api = fakeApi({ plan: [refused(404, 'NOT_FOUND', 'No completed site analysis.')] });
    await expect(api.checkDomain()).rejects.toThrow('No completed site analysis.');
  });
});
