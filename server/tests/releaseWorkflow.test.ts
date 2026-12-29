import { describe, it, expect } from 'vitest';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { parse } from 'yaml';

// The workflows that test a self-hosted copy and publish its images. They run
// only on GitHub, so this test holds the points that must not get lost.
const ROOT = path.resolve(import.meta.dirname, '../..');
const read = (file: string) => readFileSync(path.join(ROOT, file), 'utf8');

interface Step {
  id?: string;
  name?: string;
  if?: string;
  run?: string;
  uses?: string;
  with?: Record<string, unknown>;
}
interface Job {
  name?: string;
  needs?: string | string[];
  if?: string;
  uses?: string;
  with?: Record<string, string>;
  environment?: unknown;
  permissions?: Record<string, string>;
  secrets?: unknown;
  steps?: Step[];
  strategy?: { matrix: { include: { arch: string; runner: string }[] } };
}
interface Workflow {
  name: string;
  on: Record<string, { branches?: string[]; tags?: string[]; paths?: string[] } | null>;
  permissions: Record<string, string>;
  jobs: Record<string, Job>;
}

const STACK = '.github/workflows/stack-test.yml';
const RELEASE = '.github/workflows/release.yml';
const DOCS = '.github/workflows/docs-test.yml';
const stack = parse(read(STACK)) as Workflow;
const release = parse(read(RELEASE)) as Workflow;
const docs = parse(read(DOCS)) as Workflow;
const publish = release.jobs.publish;
const steps = (workflow: Workflow) => Object.values(workflow.jobs).flatMap((j) => j.steps ?? []);
const text = (job: Job) => (job.steps ?? []).map((step) => step.run ?? '').join('\n');

describe.each([
  [STACK, stack],
  [RELEASE, release],
  [DOCS, docs],
])('%s', (file, workflow) => {
  it('may only read, except the job that publishes', () => {
    expect(workflow.permissions).toEqual({ contents: 'read' });
    const others = Object.entries(workflow.jobs).filter(([name]) => name !== 'publish');
    for (const [name, job] of others) expect(job.permissions, name).toBeUndefined();
  });

  it('uses no environment and no secret of the repository', () => {
    for (const job of Object.values(workflow.jobs)) {
      expect(job.environment).toBeUndefined();
      expect(job.secrets).toBeUndefined();
    }
    expect(read(file)).not.toMatch(/secrets[.[]/);
  });

  it('pins the actions of other authors to a commit, with the version in a comment', () => {
    const used = steps(workflow).flatMap((step) => step.uses ?? []);
    const others = used.filter((action) => !action.startsWith('actions/'));
    expect(others.length).toBeGreaterThan(0);
    for (const action of others) {
      expect(action).toMatch(/^[\w-]+\/[\w-]+@[0-9a-f]{40}$/);
      expect(read(file)).toContain(`${action} # v`);
    }
  });

  it('never ignores a failure', () => {
    expect(read(file)).not.toContain('continue-on-error');
  });

  it('has no job with the name of a required check on main', () => {
    const names = Object.entries(workflow.jobs).map(([id, job]) => job.name ?? id);
    for (const required of ['Test', 'gitleaks']) expect(names).not.toContain(required);
  });

  it('has a name that starts no other workflow', () => {
    for (const other of readdirSync(path.join(ROOT, '.github/workflows'))) {
      const { on } = parse(read(`.github/workflows/${other}`)) as {
        on: { workflow_run?: { workflows: string[] } };
      };
      expect(on.workflow_run?.workflows ?? [], other).not.toContain(workflow.name);
    }
  });
});

describe('the artifacts of all workflows', () => {
  const files = readdirSync(path.join(ROOT, '.github/workflows'));
  const uploads = files.flatMap((file) =>
    steps(parse(read(`.github/workflows/${file}`)) as Workflow)
      .filter((step) => step.uses?.startsWith('actions/upload-artifact'))
      .map((step) => [file, step.with ?? {}] as const),
  );

  it('have no hidden path, because the action skips those', () => {
    expect(uploads.length).toBeGreaterThan(2);
    for (const [file, input] of uploads) {
      if (input['include-hidden-files'] === true) continue;
      // An expression could hide a dot from this test.
      expect(input.path, file).not.toMatch(/(^|[/\n])\s*\.[^./]|\$\{\{/);
    }
  });
});

describe('stack test', () => {
  it('runs on main, for a release, by hand, and for a pull request that can break a copy', () => {
    expect(Object.keys(stack.on).sort()).toEqual([
      'pull_request',
      'push',
      'workflow_call',
      'workflow_dispatch',
    ]);
    expect(stack.on.push).toEqual({ branches: ['main'] });
    const paths = stack.on.pull_request?.paths ?? [];
    for (const needed of ['Dockerfile', 'docker-compose*.yml', 'shared/schemas/**']) {
      expect(paths).toContain(needed);
    }
    // A file that moved would no longer start the test.
    const plain = paths.filter((file) => !file.includes('*'));
    expect(plain.filter((file) => !existsSync(path.join(ROOT, file)))).toEqual([]);
  });

  it('runs on both platforms, each on its own computer', () => {
    expect(stack.jobs.stack.strategy?.matrix.include).toEqual([
      { arch: 'amd64', runner: 'ubuntu-24.04' },
      { arch: 'arm64', runner: 'ubuntu-24.04-arm' },
    ]);
  });

  it('publishes nothing, and only main writes the shared cache', () => {
    const builds = steps(stack).filter((step) => step.uses?.startsWith('docker/build-push-action'));
    expect(builds).toHaveLength(2);
    for (const { with: input } of builds) {
      expect(input).not.toHaveProperty('push');
      expect(input?.outputs).not.toMatch(/registry|push/);
      const shared = String(input?.['cache-to'])
        .split('\n')
        .filter((line) => line && line !== 'type=inline');
      expect(shared).toHaveLength(1);
      expect(shared[0]).toContain("github.ref == 'refs/heads/main' &&");
    }
  });

  it('keeps the images in every run except for a pull request', () => {
    // Else only a release shows that the upload is broken.
    const upload = steps(stack).find((step) => String(step.with?.name).startsWith('images-'));
    expect(upload?.if).toBe("github.event_name != 'pull_request'");
    expect(upload?.with).toMatchObject({ path: 'images/*.tar', 'if-no-files-found': 'error' });
    expect(read('.gitignore')).toContain('\n/images/\n');
    for (const image of ['genready', 'extractor']) {
      expect(read(STACK)).toContain(`type=oci,dest=images/${image}.tar`);
    }
  });

  it('tests the images that it built', () => {
    const tested = steps(stack).find((step) => step.run?.includes('stack-test.mjs'))?.run;
    expect(tested).toBe('node scripts/stack-test.mjs --version "$VERSION"');
  });
});

describe('docs test', () => {
  it('runs for a pull request that changes a page with commands, and by hand', () => {
    expect(Object.keys(docs.on).sort()).toEqual(['pull_request', 'workflow_dispatch']);
    const paths = docs.on.pull_request?.paths ?? [];
    for (const page of ['README.md', 'docs/development.md', 'docs/self-host/**']) {
      expect(paths).toContain(page);
    }
    const plain = paths.filter((file) => !file.includes('*'));
    expect(plain.filter((file) => !existsSync(path.join(ROOT, file)))).toEqual([]);
  });

  it('pins every action to a commit, builds without publishing and writes no cache', () => {
    for (const { uses, with: input } of steps(docs)) {
      if (uses) expect(uses).toMatch(/@[0-9a-f]{40}$/);
      expect(input ?? {}).not.toHaveProperty('push');
      expect(input ?? {}).not.toHaveProperty('cache-to');
    }
  });
});

describe('release', () => {
  it('starts only with a tag', () => {
    expect(release.on).toEqual({ push: { tags: ['v[0-9]*'] } });
  });

  it('checks first that the tag is on main and fits package.json', () => {
    const check = text(release.jobs.check);
    expect(check).toContain('git merge-base --is-ancestor HEAD origin/main');
    expect(check).toContain('release-version.mjs "$GITHUB_REF_NAME"');
    for (const [name, job] of Object.entries(release.jobs)) {
      if (name !== 'check') expect([job.needs].flat(), name).toContain('check');
    }
  });

  it('runs the same tests as the deploy, and the stack test with the tag', () => {
    const deploy = parse(read('.github/workflows/deploy.yml')) as Workflow;
    const commands = (job: Job) => (job.steps ?? []).flatMap((step) => step.run ?? []);
    // The deploy has the lint and type checks in a job of their own.
    expect(commands(release.jobs.test)).toEqual([
      ...new Set([...commands(deploy.jobs.lint), ...commands(deploy.jobs.test)]),
    ]);
    expect(release.jobs['db-test'].uses).toBe('./.github/workflows/plain-postgres.yml');
    expect(release.jobs.stack.uses).toBe(`./${STACK}`);
    expect(release.jobs.stack.with).toEqual({ tag: '${{ github.ref_name }}' });
  });

  it('publishes after all of them, only for a tag of this repository', () => {
    expect([publish.needs].flat().sort()).toEqual(['check', 'db-test', 'stack', 'test']);
    expect(publish.if).toContain("github.event_name == 'push' && github.ref_type == 'tag'");
    expect(publish.if).toContain("github.repository == 'genready/genready'");
    // These would start the job after a failed test.
    expect(publish.if).not.toMatch(/always|failure|cancelled|\|\|/);
    expect(publish.permissions).toEqual({ contents: 'write', packages: 'write' });
  });

  it('publishes the tested files and builds nothing', () => {
    expect(text(publish)).toContain('skopeo copy --preserve-digests "oci-archive:images/');
    expect(text(publish)).not.toMatch(/docker build |buildx build|npm /);
  });

  // `latest` comes from isLatest in scripts/release-version.mjs, which has its own test.
  it('makes only the highest full release the latest', () => {
    const decide = (publish.steps ?? []).find((step) => step.id === 'latest');
    expect(decide?.run).toContain('release-version.mjs "$GITHUB_REF_NAME" --published ');
    const latest = (publish.steps ?? []).filter((step) => step.run?.includes(':latest'));
    expect(latest).toHaveLength(1);
    expect(latest[0].if).toBe("steps.latest.outputs.latest == 'true'");
    expect(read(RELEASE)).toContain(
      "KIND: ${{ needs.check.outputs.prerelease == 'true' && '--prerelease' || format('--latest={0}', steps.latest.outputs.latest) }}",
    );
  });

  it('stops when GitHub does not say which versions are published', () => {
    const lists = steps(release).filter((step) => step.run?.includes('/releases'));
    expect(lists).toHaveLength(2);
    // A failed command ends the step, because nothing catches its error.
    for (const { run } of lists) {
      expect(run).toMatch(/^gh api --paginate .* > "\$RUNNER_TEMP\/published"$/m);
      expect(run).not.toMatch(/\|\| |if gh|2>/);
    }
  });

  it('attaches the Compose file and the list of settings, and names both in the notes', () => {
    const attach = text(publish);
    // GitHub gives a file that starts with a dot another name.
    expect(attach).toContain('cp .env.example "$RUNNER_TEMP/env.example"');
    expect(attach).toContain(
      'gh release create "$GITHUB_REF_NAME" docker-compose.yml "$RUNNER_TEMP/env.example"',
    );
    const notes = read('.github/release-notes.md');
    for (const file of ['`docker-compose.yml`', '`env.example`']) expect(notes).toContain(file);
  });

  it('tells people the start command of the Compose file for the upgrade', () => {
    const command = /docker compose up -d .*/.exec(read('docker-compose.yml'))?.[0];
    const notes = read('.github/release-notes.md');
    expect(notes).toContain('## Upgrade');
    expect(notes).toContain(`docker compose pull\n${command}\n`);
    expect(notes).toContain('GENREADY_VERSION={{VERSION}}');
  });
});

describe('the images', () => {
  it('have the same packages in each release, so an upgrade does not download them again', () => {
    // npm writes the version of GenReady into this file.
    expect(read('Dockerfile')).toMatch(
      /npm ci --omit=dev .*&& rm node_modules\/\.package-lock\.json/,
    );
  });
});
