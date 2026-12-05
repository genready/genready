import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { parse } from 'yaml';

// Guards for the workflows a public repository depends on.
//
// cla.yml runs on pull_request_target, which gives it the base repository's
// write token even for a pull request from a fork. That is safe only while the
// workflow never checks out or runs code from the pull request.
//
// secrets.yml installs gitleaks from a release tarball. The checksum keeps a
// changed download from running in CI.

interface Step {
  uses?: string;
  run?: string;
  with?: Record<string, unknown>;
}
interface Workflow {
  on: Record<string, unknown>;
  env?: Record<string, string>;
  jobs: Record<string, { steps: Step[] }>;
}

function load(name: string): Workflow {
  return parse(
    readFileSync(path.resolve(process.cwd(), '.github/workflows', name), 'utf8'),
  ) as Workflow;
}

function allSteps(workflow: Workflow): Step[] {
  return Object.values(workflow.jobs).flatMap((job) => job.steps);
}

describe('cla workflow', () => {
  const workflow = load('cla.yml');

  it('runs on pull_request_target', () => {
    expect(Object.keys(workflow.on)).toContain('pull_request_target');
  });

  it('never checks out code', () => {
    for (const step of allSteps(workflow)) {
      expect(step.uses ?? '').not.toMatch(/actions\/checkout/);
      expect(step.run ?? '').not.toMatch(/\bgit\b/);
    }
  });

  it('pins every action to a full commit SHA', () => {
    for (const step of allSteps(workflow)) {
      if (step.uses) expect(step.uses).toMatch(/@[0-9a-f]{40}$/);
    }
  });

  it('stores signatures outside main', () => {
    const cla = allSteps(workflow).find((s) => s.uses?.includes('contributor-assistant'));
    expect(cla?.with?.branch).toBe('cla-signatures');
  });
});

describe('secret scan workflow', () => {
  const workflow = load('secrets.yml');

  it('runs on pull requests and on pushes to main', () => {
    expect(Object.keys(workflow.on)).toEqual(expect.arrayContaining(['pull_request', 'push']));
  });

  it('checks the gitleaks download against a fixed checksum', () => {
    expect(workflow.env?.GITLEAKS_SHA256).toMatch(/^[0-9a-f]{64}$/);
    const install = allSteps(workflow).find((s) => s.run?.includes('releases/download'));
    expect(install?.run).toMatch(/sha256sum -c/);
  });

  it('scans with the repository config', () => {
    const scan = allSteps(workflow).find((s) => s.run?.includes('gitleaks git'));
    expect(scan?.run).toMatch(/--config \.gitleaks\.toml/);
  });
});

describe('deploy workflow secrets', () => {
  const workflow = parse(
    readFileSync(path.resolve(process.cwd(), '.github/workflows/deploy.yml'), 'utf8'),
  ) as { jobs: Record<string, { environment?: string; if?: string }> };

  it('runs the deploy job in the production environment', () => {
    expect(workflow.jobs.deploy.environment).toBe('production');
  });
});
