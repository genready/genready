import { randomUUID } from 'node:crypto';
import { describe, it, expect } from 'vitest';
// The client of the GitHub Action, with a fake fetch and a fake clock.
import { checkDomain, checkUrl } from '../../integrations/github-action/api.js';
import { analyzeBodySchema } from '../routes/analyzeBody';

const API = 'https://genready.ai/api/v1';
const ID = '22222222-2222-4222-8222-222222222222';

type Answer = { status: number; body: unknown } | Error;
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
  const calls: { method: string; path: string; body?: string; at: number }[] = [];
  const next = (list?: Answer[]) => (list && list.length > 1 ? list.shift() : list?.[0]);

  const fetch = async (address: string, init: { method: string; body?: string }) => {
    const path = address.replace(API, '');
    calls.push({ method: init.method, path, body: init.body, at: time });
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
    return new Response(text, { status: answer.status });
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

    it('does not guess', async () => {
      const api = fakeApi({ analyze: [report()], report: [report({ findings: [unknown] })] });
      await expect(api.checkUrl()).rejects.toThrow('whether they were fixed before');
    });

    it.each(['high', 'never'])('does not need it for fail-on: %s', async (failOn) => {
      const api = fakeApi({ analyze: [report()], report: [report({ findings: [unknown] })] });
      expect((await api.checkUrl({ failOn })).findings).toEqual([unknown]);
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
