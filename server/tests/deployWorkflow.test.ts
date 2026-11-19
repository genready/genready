import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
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
