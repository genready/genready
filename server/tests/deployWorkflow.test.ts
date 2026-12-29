import { describe, it, expect } from 'vitest';
import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { parse } from 'yaml';

// A push to main IS a production deploy, and its last step runs
// `npm ci && npm run build` over SSH on the server. Cancelling that job closes
// the SSH session and kills the build halfway, which leaves dist/ half
// written (the 2026-09-03 failure). So a second merge must wait for the
// running deploy, never cancel it. Pull request runs are safe to cancel.

const workflow = parse(
  readFileSync(path.resolve(process.cwd(), '.github/workflows/deploy.yml'), 'utf8'),
) as { concurrency: { group: string; 'cancel-in-progress': boolean | string } };

const PR_ONLY = "${{ github.event_name == 'pull_request' }}";

/** Resolve cancel-in-progress for an event. Knows only the shapes allowed here. */
function cancelsInProgress(event: string): boolean {
  const value = workflow.concurrency['cancel-in-progress'];
  if (typeof value === 'boolean') return value;
  if (value.trim() === PR_ONLY) return event === 'pull_request';
  throw new Error(
    `deploy.yml cancel-in-progress has a shape this test does not know: ${value}. ` +
      'Keep it PR-only, or teach this test the new shape.',
  );
}

describe('deploy workflow concurrency', () => {
  it.each(['push', 'workflow_dispatch'])(
    'never cancels a running deploy started by %s',
    (event) => {
      expect(cancelsInProgress(event)).toBe(false);
    },
  );

  it('still cancels an older run of the same pull request', () => {
    expect(cancelsInProgress('pull_request')).toBe(true);
  });

  it('puts every deploy in one group, so deploys queue one after another', () => {
    expect(workflow.concurrency.group).toMatch(/\|\|\s*'deploy'\s*}}$/);
  });
});

// 2026-12-06: `shared/schemas/articles.test.ts` sat inside the Drizzle schema
// glob. `drizzle-kit push` loaded it, threw "Vitest cannot be imported in a
// CommonJS module", and still exited 0. From 2026-12-05 no deploy applied the
// schema: migrations 0026 and 0027 never reached production, and the restart
// into code that read `users.marketing_consent_at` broke every user lookup.
describe('deploy schema push', () => {
  const schemaDir = path.resolve(process.cwd(), 'shared/schemas');
  const deployScript = (
    parse(readFileSync(path.resolve(process.cwd(), '.github/workflows/deploy.yml'), 'utf8')) as {
      jobs: { deploy: { steps: { name?: string; with?: { script?: string } }[] } };
    }
  ).jobs.deploy.steps.find((s) => s.name === 'Deploy to server')?.with?.script;

  it('the Drizzle schema glob is shared/schemas/*.ts', () => {
    const config = readFileSync(path.resolve(process.cwd(), 'drizzle.config.ts'), 'utf8');
    expect(config).toContain("schema: './shared/schemas/*.ts'");
  });

  it('no test file sits in the schema folder, so drizzle-kit never loads vitest', () => {
    const tests = readdirSync(schemaDir).filter((f) => /\.(test|spec)\.ts$/.test(f));
    expect(tests).toEqual([]);
  });

  it('stops the deploy before the restart when the schema push prints an error', () => {
    expect(deployScript).toBeDefined();
    const script = deployScript as string;
    const push = script.indexOf('npx drizzle-kit push');
    const guard = script.search(/grep .*\/tmp\/drizzle-push\.log/);
    const restart = script.indexOf('pm2 startOrRestart');
    expect(push).toBeGreaterThan(-1);
    expect(guard).toBeGreaterThan(push);
    expect(restart).toBeGreaterThan(guard);
    expect(script.slice(guard, restart)).toContain('exit 1');
  });

  // Runs the lines of the file, not a copy of them. `npx` is a fake, and the
  // log goes to a temporary folder: on the server the real path belongs to
  // the deploy.
  // SPINNER, the two good outputs and the SQL error are what drizzle-kit
  // printed on a real database (2026-12-24).
  const SPINNER =
    "Using '@neondatabase/serverless' driver for database querying\n" +
    '[⣷] Pulling schema from database...\n\u001b[2K\u001b[1G[✓] Pulling schema from database...\n';
  const SQL_ERROR = `error: column "a" cannot be cast automatically to type integer
    at async pgPush (/app/node_modules/drizzle-kit/bin.cjs:82768:13) {
  severity: 'ERROR',
  code: '42804',
}`;
  it.each([
    ['goes on after a change', 0, `${SPINNER}[✓] Changes applied`, true],
    ['goes on without a change', 0, `${SPINNER}[i] No changes detected`, true],
    ['goes on when a line only contains the word', 0, `${SPINNER}table app_errors`, true],
    ['stops at an exit code without an error text', 1, 'DATABASE_URL must look like this', false],
    ['stops at "Error" with exit code 0', 0, 'Error: cannot load the schema', false],
    ['stops at an SQL error with exit code 0', 0, SPINNER + SQL_ERROR, false],
    ['stops at an error with white space before it', 0, ' \t Error  no schema', false],
    ['stops at an error in colour', 0, '\u001b[1m \u001b[31mERROR\u001b[39m no schema', false],
    ['stops at an error after the spinner', 0, '\u001b[2K\u001b[1Gerror: no schema', false],
  ])('%s', (_name, exitCode, output, restarts) => {
    const script = deployScript as string;
    const guard = script.search(/grep .*\/tmp\/drizzle-push\.log/);
    const end = script.indexOf('\nfi\n', guard) + '\nfi\n'.length;
    const start =
      script.indexOf('npm run build\n', script.indexOf('npm ci')) + 'npm run build\n'.length;
    const lines = script.slice(start, end);
    expect(lines).toContain('npx drizzle-kit push');

    const folder = mkdtempSync(path.join(tmpdir(), 'genready-deploy-'));
    try {
      const npx = path.join(folder, 'npx');
      writeFileSync(path.join(folder, 'output'), `${output}\n`);
      writeFileSync(npx, `#!/bin/sh\ncat output >&2\nexit ${exitCode}\n`);
      chmodSync(npx, 0o755);
      const log = path.join(folder, 'push.log');
      const result = spawnSync(
        'bash',
        ['-c', `set -e\n${lines.replaceAll('/tmp/drizzle-push.log', log)}\necho RESTART`],
        { cwd: folder, env: { PATH: `${folder}:${process.env.PATH}` }, encoding: 'utf8' },
      );
      expect(result.stdout).toContain(output);
      expect(result.stdout.includes('RESTART')).toBe(restarts);
      expect(result.status).toBe(restarts ? 0 : 1);
      expect(result.stdout.includes('Refusing to restart')).toBe(!restarts);
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  });
});

// The checks run in parallel jobs. The deploy must wait for every one, or a
// failing check would no longer stop a deploy.
describe('deploy workflow jobs', () => {
  const jobs = (
    parse(readFileSync(path.resolve(process.cwd(), '.github/workflows/deploy.yml'), 'utf8')) as {
      jobs: Record<
        string,
        {
          name?: string;
          if?: string;
          needs?: string | string[];
          uses?: string;
          steps?: { name?: string; run?: string }[];
        }
      >;
    }
  ).jobs;
  const needs = (job: string): string[] => [jobs[job]?.needs ?? []].flat();
  const runs = (job: string): string => (jobs[job]?.steps ?? []).map((s) => s.run ?? '').join('\n');
  const checks = Object.keys(jobs).filter((job) => job !== 'deploy');

  it('keeps the unit tests in the job named Test, the required check', () => {
    expect(jobs.test?.name).toBe('Test');
    expect(runs('test')).toContain('npm run test:coverage');
  });

  it('checks the types and the lint rules', () => {
    for (const command of ['npm run check', 'npm run check:tests', 'npm run lint:ci']) {
      expect(runs('lint').split('\n')).toContain(command);
    }
  });

  it('runs all database tests on Postgres and a small set on the Neon driver', () => {
    expect(jobs['db-test']?.uses).toBe('./.github/workflows/plain-postgres.yml');
    const files = runs('neon-test').match(/server\/tests\/\S+\.db\.test\.ts/g) ?? [];
    expect(files.length).toBeGreaterThan(0);
    // vitest passes when only some of the named files exist.
    for (const file of files) expect(existsSync(file), file).toBe(true);
  });

  it('builds before the merge, without the production database', () => {
    expect(runs('build')).toContain('npm run build');
    expect(JSON.stringify(jobs.build)).not.toContain('secrets.');
  });

  it('runs every check at once, also for pull requests, and never ignores a failure', () => {
    for (const job of checks) {
      expect(needs(job), job).toEqual([]);
      expect(jobs[job].if, job).toBeUndefined();
    }
    expect(JSON.stringify(jobs)).not.toContain('continue-on-error');
  });

  it('deploys only after all checks pass, and never for a pull request', () => {
    expect(needs('deploy').sort()).toEqual([...checks].sort());
    expect(jobs.deploy.if).toBe("github.event_name != 'pull_request'");
  });
});
