import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { execFileSync, spawnSync } from 'node:child_process';
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

// Runs the real deploy/release.sh on temporary folders. git, tar, mv, cp, flock
// and prune-assets.cjs are real. npm, npx, pm2, curl and sleep are fakes that
// come first in PATH and write each call to a log.
const SCRIPT = path.resolve(process.cwd(), 'deploy/release.sh');

const FAKES: Record<string, string> = {
  npm: `
echo "npm $* in $PWD" >> "$LOG"
if [ "$1" = ci ]; then
  mkdir node_modules
  [ "$KILL" = ci ] && kill -9 0
  [ "$FAIL" = 'npm ci' ] && exit 1
  echo "$VERSION" > node_modules/version
else
  mkdir -p dist/public/assets dist/public/.vite
  [ "$FAIL" = 'npm run build' ] && exit 1
  # The prerender step needs these.
  cat .env uploads/picture.png attached_assets/uploads/tracked.png > /dev/null || exit 1
  echo "$VERSION" > dist/index.js
  echo "$GENREADY_COMMIT" > "$ROOT/commit"
  echo "$VERSION" > dist/public/assets/same.js
  echo "$VERSION" > "dist/public/assets/page-$VERSION.js"
  echo "{\\"a\\":{\\"file\\":\\"assets/page-$VERSION.js\\"}}" > dist/public/.vite/manifest.json
fi`,
  npx: `
echo "npx $* in $PWD" >> "$LOG"
[ "$FAIL" = 'drizzle-kit push' ] && echo 'Error: no schema'
exit 0`,
  // Like PM2: "startOrRestart" gives a new process id and exits 0, also for a
  // release that crashes. A crash loop has another id at each look.
  pm2: `
bump() { echo $(($(cat "$ROOT/pid") + 1)) > "$ROOT/pid"; }
case "$1" in
  pid)
    [ "$BAD" = crash ] && grep -q new "$APP_DIR/dist/index.js" && bump
    cat "$ROOT/pid" ;;
  startOrRestart)
    echo "pm2 $* in $PWD with $(cat dist/index.js)" >> "$LOG"
    if [ -n "$DAEMON" ]; then /usr/bin/sleep 20 > /dev/null 2>&1 & echo $! > "$ROOT/daemon"; fi
    [ "$BAD" = pm2 ] && exit 1
    bump ;;
  *) echo "pm2 $*" >> "$LOG" ;;
esac`,
  curl: `
[ "$BAD" = silent ] && grep -q new "$APP_DIR/dist/index.js" && exit 7
echo '{"status":"ok"}'`,
  sleep: '',
  mv: `
echo "mv $(basename "\${@: -1}")" >> "$LOG"
[ "$FAIL" = mv ] && exit 1
PATH=/usr/bin:/bin mv "$@" || exit 1
[ "$KILL" = exchange ] && kill -9 0
exit 0`,
};

let root: string;
let app: string;
let stage: string;

const read = (file: string): string => readFileSync(file, 'utf8').trim();
const write = (file: string, text: string): void => {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, `${text}\n`);
};
const calls = (): string[] => (existsSync(`${root}/log`) ? read(`${root}/log`).split('\n') : []);
const count = (start: string): number => calls().filter((line) => line.startsWith(start)).length;
const live = (): string[] => [read(`${app}/node_modules/version`), read(`${app}/dist/index.js`)];
const env = (extra: Record<string, string>): NodeJS.ProcessEnv => ({
  PATH: `${root}/bin:${process.env.PATH}`,
  HOME: root,
  ROOT: root,
  LOG: `${root}/log`,
  APP_DIR: app,
  STAGE_DIR: stage,
  CHECK_TRIES: '3',
  MIN_FREE_GB: '0',
  VERSION: 'new',
  FAIL: '',
  KILL: '',
  BAD: '',
  DAEMON: '',
  ...extra,
});
// setsid: a fake that kills its process group must not kill vitest.
const run = (command: string, extra: Record<string, string> = {}) =>
  spawnSync('setsid', ['--wait', 'bash', SCRIPT, command], { env: env(extra), encoding: 'utf8' });

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), 'genready-release-'));
  app = `${root}/app`;
  stage = `${root}/stage`;
  for (const [name, body] of Object.entries(FAKES)) {
    write(`${root}/bin/${name}`, `#!/bin/bash${body}`);
    chmodSync(`${root}/bin/${name}`, 0o755);
  }
  write(`${root}/pid`, '100');

  write(`${app}/.gitignore`, 'node_modules\ndist\n.env\n/uploads/\nattached_assets/uploads/logos/');
  write(`${app}/ecosystem.config.cjs`, 'module.exports = {};');
  // Git tracks one file in this folder, like in the real repository.
  write(`${app}/attached_assets/uploads/tracked.png`, 'tracked');
  mkdirSync(`${app}/scripts`);
  for (const file of ['prune-assets.cjs', 'build-outcome.cjs']) {
    copyFileSync(path.resolve(process.cwd(), 'scripts', file), `${app}/scripts/${file}`);
  }
  const git = (...args: string[]) => execFileSync('git', args, { cwd: app });
  git('init', '-q');
  git('add', '.');
  git(
    ...['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false'],
    ...['commit', '-q', '-m', 'first'],
  );

  write(`${app}/.env`, 'KEY=value');
  write(`${app}/uploads/picture.png`, 'picture');
  write(`${app}/attached_assets/uploads/logos/logo.png`, 'logo');
  write(`${app}/node_modules/version`, 'old');
  write(`${app}/dist/index.js`, 'old');
  for (const file of ['same.js', 'page-old.js', 'page-ancient.js']) {
    write(`${app}/dist/public/assets/${file}`, 'old');
  }
  const daysAgo = (days: number): Date => new Date(Date.now() - days * 24 * 60 * 60 * 1000);
  utimesSync(`${app}/dist/public/assets/page-old.js`, daysAgo(3), daysAgo(3));
  utimesSync(`${app}/dist/public/assets/page-ancient.js`, daysAgo(30), daysAgo(30));
});

afterEach(() => {
  if (existsSync(`${root}/daemon`)) process.kill(Number(read(`${root}/daemon`)));
  rmSync(root, { recursive: true, force: true });
});

// `mv --exchange` is in GNU coreutils 9.5 and later. Without it a developer's
// machine skips these tests. CI never skips them.
const canExchange = spawnSync('mv', ['--help'], { encoding: 'utf8' }).stdout?.includes(
  '--exchange',
);

describe.skipIf(!canExchange && !process.env.CI)('deploy/release.sh', () => {
  it('builds in the stage and exchanges node_modules and dist', () => {
    const result = run('deploy');
    expect(result.stderr).toBe('');
    expect(result.status).toBe(0);
    expect(calls()).toEqual([
      `npm ci --production=false in ${stage}`,
      `npm run build in ${stage}`,
      `npx drizzle-kit push in ${stage}`,
      'mv node_modules',
      'mv dist',
      `pm2 startOrRestart ecosystem.config.cjs --only genready --update-env in ${app} with new`,
      'pm2 save',
    ]);
    expect(live()).toEqual(['new', 'new']);
    expect(read(`${stage}/node_modules/version`)).toBe('old');
    expect(read(`${stage}/dist/index.js`)).toBe('old');
  });

  // The stage has no .git, and an error in production names its release.
  it('tells the build which commit it is', () => {
    expect(run('build').status).toBe(0);
    const commit = execFileSync('git', ['rev-parse', '--short=8', 'HEAD'], { cwd: app });
    expect(read(`${root}/commit`)).toBe(commit.toString().trim());
  });

  it('deploys to a server that has no build yet', () => {
    rmSync(`${app}/node_modules`, { recursive: true });
    rmSync(`${app}/dist`, { recursive: true });
    write(`${root}/pid`, '0');
    expect(run('deploy').status).toBe(0);
    expect(live()).toEqual(['new', 'new']);
  });

  it('build stops before the schema push', () => {
    expect(run('build').status).toBe(0);
    expect(calls().map((line) => line.split(' ')[0])).toEqual(['npm', 'npm']);
    expect(live()).toEqual(['old', 'old']);
  });

  it.each(['npm ci', 'npm run build', 'drizzle-kit push'])(
    'leaves the live site alone when %s fails',
    (step) => {
      expect(run('deploy', { FAIL: step }).status).toBe(1);
      expect(live()).toEqual(['old', 'old']);
      expect(count('mv')).toBe(0);
      expect(count('pm2')).toBe(0);
    },
  );

  it('works after a run that was killed during npm ci', () => {
    expect(run('deploy', { KILL: 'ci' }).status).not.toBe(0);
    expect(live()).toEqual(['old', 'old']);
    expect(run('deploy').status).toBe(0);
    expect(live()).toEqual(['new', 'new']);
  });

  it('works after a run that was killed between the two exchanges', () => {
    expect(run('deploy', { KILL: 'exchange' }).status).not.toBe(0);
    expect(live()).toEqual(['new', 'old']);
    expect(run('deploy', { VERSION: 'newer' }).status).toBe(0);
    expect(live()).toEqual(['newer', 'newer']);
  });

  // "pm2": PM2 itself fails and the old process keeps running.
  it.each([
    ['does not answer', 'silent'],
    ['keeps crashing', 'crash'],
    ['is not started by PM2', 'pm2'],
  ])('goes back when the new release %s', (_name, bad) => {
    const result = run('deploy', { BAD: bad });
    expect(result.status).toBe(1);
    expect(live()).toEqual(['old', 'old']);
    const restarts = calls().filter((line) => line.startsWith('pm2 startOrRestart'));
    expect(restarts.map((line) => line.split(' with ')[1])).toEqual(['new', 'old']);
  });

  it('stops before the restart when the exchange fails', () => {
    expect(run('deploy', { FAIL: 'mv' }).status).toBe(1);
    expect(live()).toEqual(['old', 'old']);
    expect(count('mv')).toBe(1);
    expect(count('pm2')).toBe(0);
  });

  it('keeps the old asset files, with their dates, and never writes to a live file', () => {
    const assets = `${app}/dist/public/assets`;
    const date = statSync(`${assets}/page-old.js`).mtimeMs;
    expect(run('deploy').status).toBe(0);
    expect(read(`${assets}/page-old.js`)).toBe('old');
    expect(statSync(`${assets}/page-old.js`).mtimeMs).toBe(date);
    expect(read(`${assets}/same.js`)).toBe('new');
    expect(existsSync(`${assets}/page-ancient.js`)).toBe(false);
    // The old release, now in the stage, is complete.
    expect(read(`${stage}/dist/public/assets/same.js`)).toBe('old');
    expect(read(`${stage}/dist/public/assets/page-ancient.js`)).toBe('old');
  });

  it('never deletes through a link', () => {
    expect(run('deploy').status).toBe(0);
    expect(run('deploy').status).toBe(0);
    expect(read(`${app}/.env`)).toBe('KEY=value');
    expect(read(`${app}/uploads/picture.png`)).toBe('picture');
    expect(read(`${app}/attached_assets/uploads/tracked.png`)).toBe('tracked');
    expect(read(`${app}/attached_assets/uploads/logos/logo.png`)).toBe('logo');
  });

  it('rollback exchanges the folders and restarts', () => {
    expect(run('deploy').status).toBe(0);
    expect(run('rollback').status).toBe(0);
    expect(live()).toEqual(['old', 'old']);
    expect(count('pm2 startOrRestart')).toBe(2);
    expect(count('npm')).toBe(2);
    expect(run('rollback').status).toBe(0);
    expect(live()).toEqual(['new', 'new']);
  });

  it.each([
    ['a failed build', 'deploy', { FAIL: 'npm ci' }],
    ['a stopped build', 'deploy', { KILL: 'ci' }],
    ['a build without a deploy', 'build', {}],
    ['a release that does not answer', 'deploy', { BAD: 'silent' }],
    ['a rollback that was stopped in the middle', 'rollback', { KILL: 'exchange' }],
  ])('refuses a rollback after %s', (_name, command, extra) => {
    expect(run('deploy', { VERSION: 'first' }).status).toBe(0);
    run(command, extra as Record<string, string>);
    const before = calls().length;
    const result = run('rollback');
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('No release to go back to');
    expect(calls()).toHaveLength(before);
  });

  it('refuses a second run at the same time', () => {
    const result = spawnSync('flock', [`${stage}.lock`, 'bash', SCRIPT, 'deploy'], {
      env: env({}),
      encoding: 'utf8',
    });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('is running');
    expect(calls()).toEqual([]);
  });

  it('does not leave the lock to the PM2 daemon', () => {
    expect(run('deploy', { DAEMON: '1' }).status).toBe(0);
    expect(run('rollback').status).toBe(0);
  });

  it('refuses to build with too little disk', () => {
    const result = run('deploy', { MIN_FREE_GB: '999999' });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('disk');
    expect(calls()).toEqual([]);
  });

  it('refuses an unknown command', () => {
    expect(run('deplyo').status).toBe(1);
    expect(calls()).toEqual([]);
  });
});
