import { describe, it, expect } from 'vitest';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { parse } from 'yaml';
import config from '../../vitest.config';

// The same database tests also run on a plain Postgres 16, as a self-hosted
// copy has it (phase 5). The job needs no secret, so it also runs for a pull
// request from a fork. It has its own workflow file: a red job in deploy.yml
// makes the whole run of the deploy fail, and the workflows that wait for a
// successful deploy run (post-deploy-smoke.yml, ai-readiness.yml) would skip
// without a message. The deploy does not wait for it yet.
const FILE = '.github/workflows/plain-postgres.yml';

interface Step {
  name?: string;
  run?: string;
  uses?: string;
}
interface Job {
  name?: string;
  needs?: string | string[];
  environment?: unknown;
  'timeout-minutes'?: number;
  env?: Record<string, string>;
  services?: Record<string, { image?: string; options?: string }>;
  steps: Step[];
}
interface Workflow {
  name?: string;
  on: {
    pull_request?: unknown;
    push?: { branches?: string[] };
    workflow_dispatch?: unknown;
  };
  permissions?: Record<string, string>;
  concurrency?: { group: string; 'cancel-in-progress': boolean | string };
  jobs: Record<string, Job>;
}

const read = (file: string) => readFileSync(path.resolve(process.cwd(), file), 'utf8');
const workflow = (existsSync(FILE) ? parse(read(FILE)) : {}) as Workflow;
const plain = workflow.jobs?.['db-test-plain'];
const deploy = parse(read('.github/workflows/deploy.yml')) as Workflow;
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
    else if (/\.db\.test\.tsx?$/.test(entry.name)) found.push(path.relative(process.cwd(), full));
  }
  return found.sort();
}

describe('plain Postgres workflow file', () => {
  it('is its own workflow, so a red job does not fail the run of the deploy', () => {
    expect(existsSync(FILE)).toBe(true);
    expect(workflow.name).toBe('Database tests (plain Postgres)');
    expect(Object.keys(workflow.jobs)).toEqual(['db-test-plain']);
    expect(Object.keys(deploy.jobs)).not.toContain('db-test-plain');
  });

  it('runs for pull requests (also from forks), pushes to main and by hand', () => {
    expect(workflow.on.pull_request).not.toBeUndefined();
    expect(workflow.on.push?.branches).toEqual(['main']);
    expect('workflow_dispatch' in workflow.on).toBe(true);
  });

  it('may only read the repository', () => {
    expect(workflow.permissions).toEqual({ contents: 'read' });
  });

  it('has its own group, which cancels only an older run of the same pull request', () => {
    const concurrency = workflow.concurrency;
    expect(concurrency?.group).toContain('plain-postgres');
    expect(concurrency?.group).not.toMatch(/'deploy'/);
    expect(String(concurrency?.['cancel-in-progress']).trim()).toBe(
      "${{ github.event_name == 'pull_request' }}",
    );
    // A push to main must not wait for, or cancel, another run.
    expect(concurrency?.group).toContain('github.run_id');
  });

  it('is a job with the name that the branch protection can list', () => {
    expect(plain?.name).toBe('Database tests (plain Postgres)');
    expect(plain['timeout-minutes']).toBeGreaterThan(0);
  });

  it('runs at the same time as the other jobs, and the deploy does not wait for it yet', () => {
    expect(plain.needs ?? []).toEqual([]);
    const deployNeeds = deploy.jobs.deploy.needs;
    expect([deployNeeds ?? []].flat()).toEqual(['test', 'db-test']);
  });

  it('uses a Postgres 16 service with a health check', () => {
    const postgres = plain.services?.postgres;
    expect(postgres?.image).toBe('postgres:16-alpine');
    expect(postgres?.options).toContain('--health-cmd');
    expect(postgres?.options).toContain('pg_isready');
  });

  it('needs no secret, no environment and never ignores a failure', () => {
    // A fork's pull request gets no secret and no environment.
    expect(JSON.stringify(workflow)).not.toMatch(/secrets\./);
    expect(plain.environment).toBeUndefined();
    expect(JSON.stringify(workflow)).not.toContain('continue-on-error');
    expect(JSON.stringify(workflow)).not.toContain('E2E_DATABASE_URL');
  });

  it('uses the plain driver on the service, on a database of its own', () => {
    expect(plain.env?.DATABASE_DRIVER).toBe('pg');
    expect(plain.env?.DATABASE_URL).toMatch(/^postgresql:\/\/postgres:[^@]+@localhost:5432\/\w+$/);
  });

  it('uses the same actions as the jobs of deploy.yml', () => {
    const used = (steps: Step[]) => steps.map((s) => s.uses).filter(Boolean);
    for (const action of used(plain.steps)) {
      expect(used(deploy.jobs.test.steps)).toContain(action);
    }
  });

  // A renamed column makes drizzle-kit ask a question. In CI it finds no
  // terminal, makes no file and ends with 0. A separate step that only looks
  // at the files would pass. The script reads the printed error too.
  it('checks the files only with the script, which also reads the error of drizzle-kit', () => {
    expect(commands.filter((run) => run.includes('db:generate'))).toEqual([]);
    expect(indexOf('scripts/check-selfhost-schema.sh')).toBeGreaterThan(-1);
  });

  it('compares the files with drizzle-kit push, then makes the tables from the files', () => {
    const compare = indexOf('scripts/check-selfhost-schema.sh');
    const create = indexOf('scripts/migrate-selfhost.ts');
    const tests = indexOf('npx vitest run');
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

  it('also finds a db test file that ends with .tsx', () => {
    // The search above and the filter of vitest both take x.db.test.tsx.
    expect(filter && 'client/src/x.db.test.tsx'.includes(filter)).toBe(true);
    expect('x.db.test.tsx').toMatch(/\.db\.test\.tsx?$/);
  });

  it('leaves the Neon job as it was: only the files of server/tests', () => {
    const neon = deploy.jobs['db-test'];
    expect(neon.name).toBe('Database tests');
    const run = neon.steps.find((s) => s.run?.includes('vitest'))?.run ?? '';
    expect(run).toContain('server/tests/*.db.test.ts');
    expect(run).not.toContain('selfHost');
  });
});
