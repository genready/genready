import { describe, it, expect } from 'vitest';
import { spawnSync } from 'node:child_process';
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

// scripts/check-selfhost-schema.sh is the one check of the files in
// migrations/selfhost in CI. A renamed column makes `drizzle-kit generate` ask
// a question. CI has no terminal, so it prints an error, makes no file and
// ends with 0. The script must stop there too, and in both cases tell the
// contributor what to do. The tests run a copy of the script in a temporary
// folder with a fake `npm` and a fake `npx`: no database, nothing in the repo.
const SCRIPT = path.resolve(process.cwd(), 'scripts/check-selfhost-schema.sh');
const NO_TERMINAL =
  'Error: Interactive prompts require a TTY terminal (process.stdin.isTTY or process.stdout.isTTY is false).';

function run(npm: string, npx = 'echo "Both databases are the same."') {
  const root = mkdtempSync(path.join(tmpdir(), 'genready-schema-check-'));
  try {
    mkdirSync(path.join(root, 'scripts'));
    mkdirSync(path.join(root, 'migrations/selfhost'), { recursive: true });
    writeFileSync(path.join(root, 'migrations/selfhost/0000_baseline.sql'), 'SELECT 1;\n');
    copyFileSync(SCRIPT, path.join(root, 'scripts/check-selfhost-schema.sh'));
    const bin = path.join(root, 'bin');
    mkdirSync(bin);
    for (const [name, body] of [
      ['npm', npm],
      ['npx', npx],
    ]) {
      writeFileSync(path.join(bin, name), `#!/bin/sh\n${body}\n`);
      chmodSync(path.join(bin, name), 0o755);
    }
    const result = spawnSync('bash', [path.join(root, 'scripts/check-selfhost-schema.sh')], {
      cwd: root,
      env: { PATH: `${bin}:${process.env.PATH}`, DATABASE_URL: 'postgresql://x:y@localhost/z' },
      encoding: 'utf8',
    });
    return { status: result.status, text: `${result.stdout}\n${result.stderr}` };
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

/** What the contributor must do, in both failure cases. */
function expectInstruction(text: string) {
  expect(text).toContain("Run 'npm run db:generate' in a terminal");
  expect(text).toContain('answer the question about a renamed column');
  expect(text).toContain('commit the new files in migrations/selfhost');
}

describe('scripts/check-selfhost-schema.sh', () => {
  it('stops when a schema change has no file, and says what to do', () => {
    const { status, text } = run('echo "new" > migrations/selfhost/0001_new.sql');
    expect(status).toBe(1);
    expect(text).toContain('A schema change has no file in migrations/selfhost.');
    expectInstruction(text);
  });

  it('stops at a renamed column: drizzle-kit asks, finds no terminal and ends with 0', () => {
    const { status, text } = run(`echo '${NO_TERMINAL}'; exit 0`);
    expect(status).toBe(1);
    expect(text).toContain(NO_TERMINAL);
    expect(text).toContain('drizzle-kit asked a question that CI cannot answer.');
    expectInstruction(text);
  });

  it('stops when drizzle-kit fails with an exit code', () => {
    const { status, text } = run('echo "boom"; exit 3');
    expect(status).toBe(1);
    expectInstruction(text);
  });

  it('goes on to the comparison when there is nothing to add', () => {
    const { status, text } = run('echo "No schema changes, nothing to migrate"');
    expect(status).toBe(0);
    expect(text).toContain('migrations/selfhost is complete.');
    expect(text).toContain('Both databases are the same.');
  });

  it('fails when the comparison fails', () => {
    const { status } = run('echo ok', 'echo "The databases are different."; exit 1');
    expect(status).toBe(1);
  });
});
