import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';

/**
 * The GitHub Action as a runner starts it: `node index.js` in a folder of its
 * own, against a local server that is GenReady and GitHub in one.
 */

const key = randomUUID();
const token = randomUUID();
const ID = '22222222-2222-4222-8222-222222222222';
const regressed = {
  ruleId: 'crawl.robots.ai_blocked',
  metric: 'AI Access Rules',
  severity: 'high',
  determinism: 'deterministic',
  scope: { urls: ['https://example.com/'] },
  state: { status: 'regressed' },
};
const open = { ...regressed, state: { status: 'open' } };

let folder: string;
let server: Server;
let origin: string;
/** What GenReady answers for the report, and for the first request. */
let reportAnswer: { status: number; body: object };
let analyzeAnswer: { status: number; body: object } | null;
let planAnswer: { status: number; body: object };
let comments: { method?: string; body: string }[];

const complete = (findings: unknown) => ({
  status: 200,
  body: { data: { reportId: ID, status: 'completed', url: 'https://example.com/', findings } },
});

beforeAll(async () => {
  folder = mkdtempSync(path.join(tmpdir(), 'genready-action-'));
  cpSync(path.resolve('integrations/github-action'), path.join(folder, 'action'), {
    recursive: true,
  });
  writeFileSync(path.join(folder, 'event.json'), '{"pull_request":{"number":7}}');

  server = createServer((req, res) => {
    let body = '';
    req.on('data', (chunk) => (body += chunk));
    req.on('end', () => {
      let answer: { status: number; body: object } = { status: 200, body: [] };
      if (req.url?.startsWith('/repos/')) {
        if (req.method !== 'GET') comments.push({ method: req.method, body });
      } else if (req.url === '/api/v1/analyze' && analyzeAnswer) answer = analyzeAnswer;
      else if (req.url === '/api/v1/analyze' || req.url === `/api/v1/reports/${ID}`)
        answer = reportAnswer;
      else if (req.url === '/api/v1/domains/d-1/fix-plan') answer = planAnswer;
      else answer = { status: 404, body: { error: { message: `no ${req.url}` } } };
      res.writeHead(answer.status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(answer.body));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise((resolve) => server.close(resolve));
  rmSync(folder, { recursive: true, force: true });
});

beforeEach(() => {
  comments = [];
  analyzeAnswer = null;
  for (const file of ['output', 'summary']) writeFileSync(path.join(folder, file), '');
});
afterEach(() => expect(comments.length).toBeLessThanOrEqual(1));

async function run(inputs: Record<string, string> = {}) {
  const { code, log } = await new Promise<{ code: number; log: string }>((resolve) => {
    execFile(
      process.execPath,
      [path.join(folder, 'action', 'index.js')],
      {
        env: {
          PATH: process.env.PATH,
          GITHUB_API_URL: origin,
          GITHUB_REPOSITORY: 'example/site',
          GITHUB_EVENT_PATH: path.join(folder, 'event.json'),
          GITHUB_OUTPUT: path.join(folder, 'output'),
          GITHUB_STEP_SUMMARY: path.join(folder, 'summary'),
          INPUT_API_KEY: key,
          INPUT_GITHUB_TOKEN: token,
          INPUT_URL: 'https://example.com/',
          INPUT_API_URL: `${origin}/api/v1`,
          ...inputs,
        },
      },
      (error, stdout, stderr) =>
        resolve({ code: error ? Number(error.code) : 0, log: stdout + stderr }),
    );
  });
  const read = (file: string) => readFileSync(path.join(folder, file), 'utf8');
  const result = { code, log, output: read('output'), summary: read('summary') };
  // A public pull request shows all of this, and GitHub hides secrets only in the log.
  const shown = JSON.stringify([result, comments]);
  for (const secret of [key, token, 'hunter2', 'bypass-1']) expect(shown).not.toContain(secret);
  return result;
}

describe('the GitHub Action', () => {
  it('fails the job when a fixed high finding came back', async () => {
    reportAnswer = complete([regressed]);
    const { code, output, summary } = await run();

    expect(code).toBe(1);
    expect(output).toContain('findings-count=1\nblocking-count=1\n');
    expect(summary).toContain('1 blocking problem');
    expect(comments[0].body).toContain('1 blocking problem');
  });

  it('passes when nothing came back', async () => {
    reportAnswer = complete([open]);
    const { code, log } = await run();

    expect(code).toBe(0);
    expect(log).toContain('1 finding, nothing blocking.');
  });

  it('links to the report on the server of api-url', async () => {
    reportAnswer = complete([]);
    const { output, summary } = await run();

    expect(output).toContain(`report-url=${origin}/report/${ID}\n`);
    expect(summary).toContain(`${origin}/report/${ID}`);
    expect(summary).not.toContain('genready.ai');
  });

  it('says that a regression is there when fail-on is never', async () => {
    reportAnswer = complete([regressed]);
    const { code, log, summary } = await run({ INPUT_FAIL_ON: 'never' });

    expect(code).toBe(0);
    expect(summary).toContain('1 of them was fixed before and came back');
    expect(summary).not.toContain('Merging is fine');
    expect(log).not.toContain('nothing blocking');
  });

  describe('when the scan failed', () => {
    beforeEach(() => {
      const error = { code: 'ANALYSIS_FAILED', message: 'The site refused us.\n\n::error::x' };
      analyzeAnswer = { status: 500, body: { error } };
    });

    it('fails the job, gives the reason and corrects the comment', async () => {
      const { code, log, output, summary } = await run();

      expect(code).toBe(1);
      expect(log).toContain('::error::');
      expect(log).toContain('The site refused us.');
      expect(log).not.toContain('\n::error::x');
      expect(output).toBe('');
      expect(summary).toContain('not checked');
      expect(comments[0].body).toContain('not checked');
      expect(log + summary).not.toMatch(/nothing blocking|no findings|✅/);
    });

    it('warns and passes with fail-on: never, as the README promises', async () => {
      const { code, log, summary } = await run({ INPUT_FAIL_ON: 'never' });

      expect(code).toBe(0);
      expect(log).toContain('::warning::');
      expect(summary).toContain('not checked');
    });
  });

  it('fails for a key without the findings, also with fail-on: never', async () => {
    reportAnswer = {
      status: 200,
      body: { data: { reportId: ID, findings: null, locked: ['fixChecklist'] } },
    };
    const { code, log, summary } = await run({ INPUT_FAIL_ON: 'never' });

    expect(code).toBe(1);
    expect(log + summary).not.toMatch(/nothing blocking|no findings|✅/);
  });

  it('warns when a self-hosted copy is too old', async () => {
    reportAnswer = complete([]);
    analyzeAnswer = reportAnswer;
    const { code, log, summary } = await run();

    expect(code).toBe(0);
    expect(log).toMatch(/::warning::.*0\.1\.3/);
    expect(summary).toContain('0.1.3');
  });

  describe('with domain-id', () => {
    const site = { INPUT_URL: '', INPUT_DOMAIN_ID: 'd-1' };
    const plan = (over: object) => ({
      status: 200,
      body: { data: { domainId: 'd-1', findings: [], failedPages: 0, ...over } },
    });
    const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();

    it('passes for a new analysis, with its date and what is missing', async () => {
      const blockedRun = { siteAnalysisId: 's-1', error: 'robots.txt blocks our crawler.' };
      const analyzedAt = daysAgo(1);
      planAnswer = plan({ analyzedAt, blockedRun, failedPages: 3 });
      const { code, summary } = await run(site);

      expect(code).toBe(0);
      expect(summary).toContain(analyzedAt.slice(0, 10));
      expect(summary).toContain('3 pages could not be read.');
      expect(summary).toContain('robots.txt blocks our crawler.');
    });

    it('fails for an old analysis, and only warns with fail-on: never', async () => {
      planAnswer = plan({ analyzedAt: daysAgo(9) });
      const { code, log, summary } = await run(site);
      expect(code).toBe(1);
      expect(log + summary).not.toMatch(/nothing blocking|no findings|✅/);

      comments = [];
      const reportOnly = await run({ ...site, INPUT_FAIL_ON: 'never' });
      expect(reportOnly.code).toBe(0);
      expect(reportOnly.log).toContain('::warning::');
      expect(reportOnly.log).not.toContain('no findings');
    });
  });

  it.each(['regressed', 'high'])('fails when robots.txt was not checked: %s', async (failOn) => {
    reportAnswer = complete([open].map((f) => ({ ...f, severity: 'low' })));
    Object.assign((reportAnswer.body as { data: object }).data, {
      scores: { details: { robots_txt: { accessUnverified: true } } },
    });
    const { code, log, output, summary } = await run({ INPUT_FAIL_ON: failOn });

    expect(code).toBe(1);
    expect(log).toContain('robots.txt');
    expect(output).toContain('findings-count=1');
    expect(summary).toContain('Not checked: ');
  });

  describe('secrets', () => {
    it.each(['two-lines-1\ntwo-lines-2', 'with a space', 'k\u00e9y'])(
      'refuses the key %j before the first request, and does not show it',
      async (bad) => {
        analyzeAnswer = { status: 500, body: { error: { message: 'there was a request' } } };
        const { code, log, summary } = await run({ INPUT_API_KEY: bad });

        expect(code).toBe(1);
        expect(log).toContain('api-key');
        // An older comment can still say that all is well.
        expect(comments[0].body).toContain('not checked');
        expect(log + summary).not.toContain('there was a request');
        for (const part of bad.split(/\s/)) expect(log + summary).not.toContain(part + '"');
        expect(log + summary).not.toContain('two-lines');
      },
    );

    it('refuses an api-url with a user name or a password', async () => {
      for (const user of ['me:hunter2', 'hunter2', ':hunter2']) {
        comments = [];
        const { code, log, summary } = await run({
          INPUT_API_URL: `https://${user}@copy.example.com/api/v1`,
        });
        expect(code).toBe(1);
        expect(log).toContain('api-url must not have a user name or a password');
        expect(summary).toContain('not checked');
      }
    });

    it('trims a key', async () => {
      reportAnswer = complete([]);
      expect((await run({ INPUT_API_KEY: ` ${key}\n` })).code).toBe(0);
    });

    // The checks for the values are in run().
    it('hides the key and the secret parts of the address in what the API answers', async () => {
      const url = 'https://me:hunter2@preview.example.com/a?bypass=bypass-1';
      const error = { code: 'ANALYSIS_FAILED', message: `No ${url} with ${key} and ${token}` };
      analyzeAnswer = { status: 500, body: { error } };
      const { summary } = await run({ INPUT_URL: url });
      expect(summary).toContain('preview.example.com/a');
    });

    it('hides them also when the server writes the address in another form', async () => {
      const url = 'https://me:hunter2 @preview.example.com/a?x=ü&bypass=bypass-1';
      const error = { code: 'ANALYSIS_FAILED', message: `No ${new URL(url).href}` };
      analyzeAnswer = { status: 500, body: { error } };
      expect((await run({ INPUT_URL: url })).summary).toContain('preview.example.com/a');
    });

    it('does not show a token that a header cannot have', async () => {
      reportAnswer = complete([]);
      const { code, log } = await run({ INPUT_GITHUB_TOKEN: 'token-a\ntoken-b' });
      expect(code).toBe(0);
      expect(log).toContain('Could not post the comment');
      expect(log).not.toContain('token-a');
    });
  });

  it('fails with a clear message for an api-url that is no address', async () => {
    const { code, log } = await run({ INPUT_API_URL: 'genready.example.com' });
    expect(code).toBe(1);
    expect(log).toContain('api-url must be a full address');
  });
});
