import { describe, it, expect } from 'vitest';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { parse } from 'yaml';
import config from '../../vitest.config';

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

// 2026-12-23: the database tests ran after the unit tests in the one Test
// job, which made the job about 14 minutes and twice crossed its limit. They
// now run in their own job at the same time. The deploy must still wait for
// both, or a failing database test would no longer stop a deploy.
describe('deploy workflow jobs', () => {
  const jobs = (
    parse(readFileSync(path.resolve(process.cwd(), '.github/workflows/deploy.yml'), 'utf8')) as {
      jobs: Record<
        string,
        { name?: string; needs?: string | string[]; steps: { name?: string; run?: string }[] }
      >;
    }
  ).jobs;
  const needs = (job: string): string[] => {
    const value = jobs[job]?.needs ?? [];
    return Array.isArray(value) ? value : [value];
  };
  const runs = (job: string): string => (jobs[job]?.steps ?? []).map((s) => s.run ?? '').join('\n');

  it('keeps the unit tests in the job named Test, the required check', () => {
    expect(jobs.test?.name).toBe('Test');
    expect(runs('test')).toContain('npm run test:coverage');
    expect(runs('test')).not.toContain('WP_DB_TESTS=1');
  });

  it('runs the database tests in their own job, one file at a time', () => {
    expect(jobs['db-test']?.name).toBe('Database tests');
    expect(runs('db-test')).toContain('WP_DB_TESTS=1');
    expect(runs('db-test')).toContain('--no-file-parallelism');
    expect(needs('db-test')).toEqual([]);
  });

  it('deploys only after both test jobs pass', () => {
    expect(needs('deploy').sort()).toEqual(['db-test', 'test']);
  });
});

// The same database tests also run on a plain Postgres 16, as a self-hosted
// copy has it (phase 5). The job needs no secret, so it also runs for a pull
// request from a fork. The deploy does not wait for it yet.
describe('plain Postgres database job', () => {
  interface Step {
    name?: string;
    run?: string;
    env?: Record<string, string>;
    'continue-on-error'?: unknown;
  }
  interface Job {
    name?: string;
    needs?: string | string[];
    environment?: unknown;
    'continue-on-error'?: unknown;
    'timeout-minutes'?: number;
    env?: Record<string, string>;
    services?: Record<string, { image?: string; options?: string }>;
    steps: Step[];
  }
  const jobs = (
    parse(readFileSync(path.resolve(process.cwd(), '.github/workflows/deploy.yml'), 'utf8')) as {
      jobs: Record<string, Job>;
    }
  ).jobs;
  const plain = jobs['db-test-plain'];
  const neon = jobs['db-test'];
  const commands = (plain?.steps ?? []).map((s) => s.run ?? '');
  const indexOf = (text: string) => commands.findIndex((run) => run.includes(text));
  /** The text that the vitest line of the job gives as the file filter. */
  const filter = commands.join('\n').match(/npx vitest run (\S+) .*--no-file-parallelism/)?.[1];

  /** Every *.db.test.ts file of the repository, without installed packages and build output. */
  function dbTestFiles(dir = process.cwd()): string[] {
    const found: string[] = [];
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.name.startsWith('.') || ['node_modules', 'dist', 'coverage'].includes(entry.name)) {
        continue;
      }
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) found.push(...dbTestFiles(full));
      else if (entry.name.endsWith('.db.test.ts')) found.push(path.relative(process.cwd(), full));
    }
    return found.sort();
  }

  it('exists, with the name that the branch protection can list', () => {
    expect(plain?.name).toBe('Database tests (plain Postgres)');
    expect(plain['timeout-minutes']).toBeGreaterThan(0);
  });

  it('runs at the same time as the other jobs, and the deploy does not wait for it yet', () => {
    expect(plain.needs ?? []).toEqual([]);
    const deployNeeds = jobs.deploy.needs;
    expect([deployNeeds ?? []].flat()).not.toContain('db-test-plain');
  });

  it('uses a Postgres 16 service with a health check', () => {
    const postgres = plain.services?.postgres;
    expect(postgres?.image).toBe('postgres:16-alpine');
    expect(postgres?.options).toContain('--health-cmd');
    expect(postgres?.options).toContain('pg_isready');
  });

  it('needs no secret, no environment and never ignores a failure', () => {
    // A fork's pull request gets no secret and no environment.
    expect(JSON.stringify(plain)).not.toMatch(/secrets\./);
    expect(plain.environment).toBeUndefined();
    expect(JSON.stringify(plain)).not.toContain('continue-on-error');
    expect(JSON.stringify(plain)).not.toContain('E2E_DATABASE_URL');
  });

  it('uses the plain driver on the service, on a database of its own', () => {
    expect(plain.env?.DATABASE_DRIVER).toBe('pg');
    expect(plain.env?.DATABASE_URL).toMatch(/^postgresql:\/\/postgres:[^@]+@localhost:5432\/\w+$/);
  });

  it('stops when a schema change has no file in migrations/selfhost, and says what to do', () => {
    const generate = indexOf('npm run db:generate');
    expect(generate).toBeGreaterThan(-1);
    expect(commands[generate]).toContain('git status --porcelain');
    expect(commands[generate]).toContain('migrations/selfhost');
    expect(commands[generate]).toContain('exit 1');
    expect(commands[generate]).toMatch(/commit/);
  });

  it('compares the files with drizzle-kit push, then makes the tables from the files', () => {
    const generate = indexOf('npm run db:generate');
    const compare = indexOf('scripts/check-selfhost-schema.sh');
    const create = indexOf('scripts/migrate-selfhost.ts');
    const tests = indexOf('npx vitest run');
    expect(compare).toBeGreaterThan(generate);
    expect(create).toBeGreaterThan(compare);
    expect(tests).toBeGreaterThan(create);
  });

  it('runs every db test file of the repository, one file at a time', () => {
    const tests = commands[indexOf('npx vitest run')];
    expect(tests).toContain('WP_DB_TESTS=1');
    expect(tests).toContain('--no-file-parallelism');
    expect(filter).toBeDefined();
    // The files check that DATABASE_URL is the one of this file.
    expect(commands.join('\n')).toMatch(/> ~\/\.genready-e2e-db/);
  });

  it('lets a new db test file in any folder run without a change of the workflow', () => {
    const files = dbTestFiles();
    // The files of the other folders are counted too.
    expect(files.length).toBeGreaterThan(30);
    expect(files).toContain('server/selfHost/migrate.db.test.ts');
    const include = (config.test?.include ?? []) as string[];
    // Node has it since 22. The installed @types/node does not know it yet.
    const { matchesGlob } = path as unknown as {
      matchesGlob(file: string, glob: string): boolean;
    };
    const missed = files.filter(
      (file) =>
        !(filter && file.includes(filter)) || !include.some((g) => matchesGlob.call(path, file, g)),
    );
    expect(missed).toEqual([]);
  });

  it('leaves the Neon job as it was: only the files of server/tests', () => {
    expect(neon.name).toBe('Database tests');
    const run = (neon.steps.find((s) => s.run?.includes('vitest'))?.run ?? '') as string;
    expect(run).toContain('server/tests/*.db.test.ts');
    expect(run).not.toContain('selfHost');
  });
});
