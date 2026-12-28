/**
 * Tests a complete self-hosted copy in Docker: the start, the first account, a
 * scan, a restart, wrong settings, the setup check, backup and restore, and the
 * upgrade from the last release. It uses its own names, port and volumes, and
 * removes them at the end.
 *
 *   node scripts/stack-test.mjs                  builds the images from this folder
 *   node scripts/stack-test.mjs --version 0.1.0  uses images that exist
 *   node scripts/stack-test.mjs --docs           only the commands of the README
 *                                                and of docs/self-host
 *   node scripts/stack-test.mjs --published      the same with the last release,
 *                                                so each command runs word for word
 *
 * It needs Docker with Compose, the Node version of package.json, `npm ci` and
 * `npx playwright install --with-deps chromium firefox webkit`. Without the
 * browsers: --skip-browsers. All options are below. After Ctrl+C, the next run
 * removes what is left.
 *
 * --docs and --published need only Docker and Node.
 */
import { randomBytes, randomUUID } from 'node:crypto';
import { appendFileSync, readFileSync } from 'node:fs';
import { networkInterfaces } from 'node:os';
import path from 'node:path';
import { backupAndRestore } from './stack-backup.mjs';
import { checkBrowsers } from './stack-browsers.mjs';
import { Copy, docker, mustRun, recordNetwork, run, Visitor } from './stack-copy.mjs';
import { followGuide } from './stack-docs.mjs';
import { checkDoctor, checkDoctorHidesValues, checkDoctorWithoutStart } from './stack-doctor.mjs';
import {
  addData,
  check,
  checkData,
  createFirstAccount,
  failures,
  need,
  newAccount,
  note,
  numbers,
  options,
  scan,
  SCAN_URL,
  signIn,
  start,
  startScan,
  VERSION,
  waitFor,
} from './stack-steps.mjs';
import {
  ATTACKS,
  forbiddenHosts,
  isInside,
  mcpToolError,
  OUTSIDE_DNS,
  PAGE_PROCESS_SCRIPT,
  pickUpgrade,
  setEnvLine,
  sizeText,
} from './stack-tools.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');
const read = (file) => readFileSync(path.join(ROOT, file), 'utf8');
const REPOSITORY = 'genready/genready';
const IMAGES = ['ghcr.io/genready/genready', 'ghcr.io/genready/extractor'];
const OLDEST_COMPOSE = 'docker/compose-bin:v2.24.0';
const WRONG_START_SECONDS = 45;
const OVERRIDE = 'docker-compose.override.yml';

const DOCS_ONLY = options.docs || options.published;

let composeText = read('docker-compose.yml');
/** The version of the last release, only with --published. */
let released;

/** Runs one part with its own copies, and always removes them. */
async function scenario(title, name, steps, settings = {}) {
  console.log(`\n== ${title}`);
  const copy = new Copy({ name, port: options.port, version: VERSION, composeText, ...settings });
  const before = failures.length;
  try {
    // A run that was stopped by hand leaves its containers and volumes.
    await copy.down();
    await steps(copy);
  } catch (err) {
    console.log(`FAIL  ${title}: ${err.message}`);
    failures.push(title);
  }
  if (failures.length > before) {
    console.log(`\n-- The state and the last log lines of ${copy.name}`);
    console.log((await copy.compose('ps', '-a')).text);
    for (const service of ['app', 'db', 'extractor']) {
      console.log(`-- ${service}\n${await copy.logs('--tail', '150', service)}`);
    }
  }
  await copy.remove();
}

// ── A new copy ─────────────────────────────────────────────────────────────

async function checkFirstPage(copy) {
  const visitor = new Visitor(copy.url());
  const home = await visitor.call('/');
  check('the start page opens at the moment when the command ends', 200, home.status);
  check('it is the page of a self-hosted copy', /name="genready-self-host"/, home.text);
  const script = /src="(\/assets\/[^"]+\.js)"/.exec(home.text)?.[1] ?? '/no-script-in-the-page';
  check(`its script ${script} loads`, 200, (await visitor.call(script)).status);
  const logo = /\/attached_assets\/uploads\/[\w.-]+\.png/.exec(read('client/src/pages/auth.tsx'));
  const picture = await visitor.call(logo[0]);
  check(
    'the picture of the sign-in page loads, also with the volume',
    'image/png',
    picture.status === 200 ? picture.headers.get('content-type') : picture.status,
  );
}

async function checkFolders(copy) {
  const folders = ['secrets', 'data', 'uploads', 'attached_assets/uploads', 'cache'];
  for (const folder of folders) {
    const line = `stat -c %U ${folder} && touch ${folder}/.t && rm ${folder}/.t && echo writes`;
    check(
      `the folder ${folder} belongs to the app, which can write there`,
      'node\nwrites',
      (await copy.compose('exec', '-T', 'app', 'sh', '-c', line)).text,
    );
  }
  const link = 'cd secrets && touch .a && ln .a .b && rm .a .b && echo links';
  check(
    'the secrets folder has hard links',
    'links',
    (await copy.compose('exec', '-T', 'app', 'sh', '-c', link)).text,
  );
  check(
    'only the app can read secrets.json',
    '600 node',
    await copy.sh("stat -c '%a %U' secrets/secrets.json"),
  );
}

/** From another computer it is closed too, as long as Docker opens only 127.0.0.1. */
async function checkPortIsPrivate(copy) {
  check(
    'Docker opens the port only on 127.0.0.1',
    `127.0.0.1:${copy.port}`,
    await copy.must('port', 'app', '5000'),
  );
  const others = Object.values(networkInterfaces())
    .flat()
    .filter(({ family, internal }) => family === 'IPv4' && !internal);
  const open = [];
  for (const { address } of others) {
    const answer = await fetch(`${copy.url(address)}/health`, {
      signal: AbortSignal.timeout(3000),
    }).catch(() => null);
    if (answer) open.push(address);
  }
  check(`the port is closed on the ${others.length} other addresses of this computer`, [], open);
}

function checkReport({ report }) {
  const { extraction_source: source, extraction_method: method } = report.deterministicData ?? {};
  check(
    'the browser of the copy opened the page and ran its JavaScript',
    'browser-rendered',
    source,
  );
  check('the extractor read the text', /^trafilatura/, method);
}

async function checkClosedDoors(copy) {
  const stranger = new Visitor(copy.url());
  const second = { ...newAccount(), username: 'second', email: 'second@example.com' };
  const refused = await stranger.post('/api/auth/register', second);
  check(
    'a second sign-up is refused',
    { status: 403, code: 'SIGNUP_CLOSED' },
    { status: refused.status, code: refused.data?.code },
  );
  const anonymous = await startScan(stranger, SCAN_URL.href);
  check(
    'a scan without an account is refused',
    { status: 401, code: 'SIGN_IN_REQUIRED' },
    { status: anonymous.status, code: anonymous.data?.code },
  );
}

async function checkBrowserFiles(copy, visitor, reportId) {
  const pdf = await visitor.call(`/api/report/${reportId}/pdf`);
  const isPdf = pdf.body.subarray(0, 5).toString() === '%PDF-' && pdf.body.length > 10_000;
  check('the report opens as a PDF file', true, isPdf || `${pdf.status} ${pdf.text.slice(0, 200)}`);
  const script = `import('playwright-chromium').then(async ({ chromium }) => {
    const browser = await chromium.launch();
    const page = await browser.newPage();
    await page.setContent('<h1>GenReady</h1>');
    const picture = await page.screenshot();
    await browser.close();
    console.log(picture.length > 1000 ? 'a picture' : 'no picture');
  });`;
  const { text } = await copy.compose('exec', '-T', 'app', 'node', '-e', script);
  check('the browser of the copy can take a screenshot', 'a picture', text);
}

async function checkPageProcess(copy) {
  const args = ['node', '--input-type=module', '-e', PAGE_PROCESS_SCRIPT];
  const { text } = await copy.compose('exec', '-T', 'app', ...args);
  check(
    'the process for very large pages gives a result, and ends first when memory is low',
    '# GenReady, oom_score_adj 1000',
    text,
  );
}

async function checkMcp(copy, { apiKey, reportId }) {
  const { data, status } = await new Visitor(copy.url()).api('/mcp', {
    method: 'POST',
    headers: {
      authorization: `Bearer ${apiKey}`,
      accept: 'application/json, text/event-stream',
    },
    json: {
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name: 'get_report', arguments: { report_id: reportId } },
    },
  });
  check('an agent can read the report over /mcp', '', status === 200 ? mcpToolError(data) : status);
}

/** The address that the app sees goes into its security log with each refused request. */
async function checkVisitorAddress(copy, visitor) {
  const { subnet } = await copy.network();
  const proxied = `/api/stack-test-${randomUUID()}`;
  const direct = `/api/stack-test-${randomUUID()}`;
  const headers = { 'x-forwarded-for': '203.0.113.9, 198.51.100.7' };
  await visitor.call(proxied, { headers });
  await visitor.call(direct);
  const addressOf = (url) =>
    // The log is written every 30 seconds.
    waitFor(60, () =>
      copy.sql(`select ip_address from security_logs where request_path = '${url}' limit 1`),
    );
  check(
    'behind a proxy, the app uses the last address of X-Forwarded-For',
    '198.51.100.7',
    await addressOf(proxied),
  );
  const own = await addressOf(direct);
  check(
    `without a proxy, the app sees an address of the Docker network ${subnet}`,
    true,
    isInside(own, subnet) || own,
  );
}

async function checkNoLockout(copy, visitor, { email }) {
  const answers = [];
  for (const attack of ATTACKS) {
    const { data } = await visitor.api(`/api/stack-test?q=${encodeURIComponent(attack)}`);
    answers.push(data?.code);
  }
  check('5 requests with an attack are refused', Array(5).fill('ATTACK_DETECTED'), answers);
  const me = await visitor.api('/api/auth/user');
  check('they do not lock out the only user', email, me.data?.email ?? me.text);
  check(
    'no address is blocked',
    '0',
    await copy.sql('select count(*) from ip_blocks where is_blocked'),
  );
}

async function checkProcesses(copy) {
  const zombies = async () =>
    (await copy.sh('ps -eo stat=,comm=')).split('\n').filter((line) => line.startsWith('Z'));
  await waitFor(15, async () => (await zombies()).length === 0);
  check('no finished process stays behind', [], await zombies());
}

async function noteMemory(copy) {
  const lines = await docker('stats', '--no-stream', '--format', '{{.Name}} {{.MemUsage}}');
  for (const line of lines.split('\n').filter((text) => text.startsWith(copy.name))) {
    const [name, used] = line.split(' ');
    note(`Memory of ${name.slice(copy.name.length + 1, -2)} after the scans`, used);
  }
}

/** An own address, so the copy scans it from the start and needs some seconds. */
async function stopDuringScan(copy, visitor) {
  const url = new URL(SCAN_URL);
  url.searchParams.set('stack-test', randomBytes(4).toString('hex'));
  const { data } = await startScan(visitor, url.href);
  await copy.must('stop', 'app');
  check(
    'a stop waits for the running scan and ends well',
    { waited: true, done: true, exitCode: '0' },
    {
      waited: (await copy.logs('app')).includes('Waiting for active analysis jobs'),
      done: (await copy.logs('app')).includes('Graceful shutdown complete'),
      exitCode: await copy.inspect('app', '{{.State.ExitCode}}'),
    },
  );
  return data?.jobId;
}

/** The start command must end with an error, and the log must say what to do. */
async function checkWrongStart(copy, what, envText, sentence) {
  copy.write('.env', envText);
  const { code, seconds } = await copy.start(WRONG_START_SECONDS);
  check(`with ${what}, the start command ends with an error`, true, code !== 0);
  check(
    `it ends in time (${seconds} seconds)`,
    true,
    seconds < WRONG_START_SECONDS + 60 || seconds,
  );
  check('the log of the app says why', sentence, await copy.logs('--tail', '50', 'app'));
}

async function newCopy(copy) {
  copy.write(OVERRIDE, OUTSIDE_DNS);
  // Makes the network and the containers, so the recorder is there before the first start.
  await copy.must('create');
  const recording = await recordNetwork(copy);
  const seconds = await start(copy, 'the start command ends without an error');
  note('First start, images already there', `${seconds} seconds`);
  await checkFirstPage(copy);
  await checkFolders(copy);
  await checkPortIsPrivate(copy);

  const account = newAccount();
  const visitor = new Visitor(copy.url());
  await createFirstAccount(visitor, account);
  await checkClosedDoors(copy);
  const from = Date.now();
  const first = await scan(visitor);
  note(`Scan of ${SCAN_URL.href}`, `${Math.round((Date.now() - from) / 1000)} seconds`);
  checkReport(first);

  const hosts = await recording.stop();
  console.log(`      hosts that the copy asked for: ${hosts.join(', ') || 'none'}`);
  check('the recorder saw the scan', true, hosts.includes(SCAN_URL.hostname) || hosts);
  check(
    `the start and the scan ask only for ${SCAN_URL.hostname}`,
    [],
    forbiddenHosts(hosts, SCAN_URL.hostname),
  );

  await checkDoctor(copy);
  const data = await addData(copy, visitor);
  await checkBrowserFiles(copy, visitor, data.reportId);
  await checkPageProcess(copy);
  await checkMcp(copy, data);
  await checkVisitorAddress(copy, visitor);
  await checkNoLockout(copy, visitor, account);
  if (!options['skip-browsers']) {
    for (const { browser, host, problem } of await checkBrowsers(copy.port, account)) {
      check(`${browser} at ${host} shows the sign-in form and keeps the cookie`, '', problem);
    }
  }
  await checkProcesses(copy);
  await noteMemory(copy);

  const lastScan = await stopDuringScan(copy, visitor);
  await copy.must('down');
  // From here on with the name server of the computer, as people have it.
  copy.delete(OVERRIDE);
  await start(copy, 'a start with new containers and the old volumes works');
  await checkData(copy, visitor, account, data);
  const finished = await visitor.api(`/api/report/${lastScan}/status`);
  check('the scan from before the stop has its report', 'complete', finished.data?.status);

  await checkWrongStart(
    copy,
    'POSTGRES_PASSWORD added after the first start',
    'POSTGRES_PASSWORD=another-password\n',
    /GenReady cannot start\..*refused the user name or password.*delete the line/,
  );
  await checkWrongStart(
    copy,
    'TRUST_PROXY=true',
    'TRUST_PROXY=true\n',
    /GenReady cannot start\. TRUST_PROXY has a value that is not allowed/,
  );
  await checkDoctorWithoutStart(copy);
  copy.delete('.env');
  await start(copy, 'without these lines the copy starts again');
  await checkData(copy, visitor, account, data);
}

// ── A copy with a .env file ────────────────────────────────────────────────

async function copyWithEnvFile(copy) {
  const password = 'p@ss/w:rd#1% "x" $HOME';
  const key = `gsk_${randomBytes(26).toString('hex')}`;
  const example = setEnvLine(read('.env.example'), 'POSTGRES_PASSWORD', `'${password}'`);
  copy.write('.env', setEnvLine(example, 'GROQ_API_KEY', key));
  await start(copy, 'it starts, with special characters in the password');
  check(
    'the app has the password from .env',
    password,
    await copy.must('exec', '-T', 'app', 'printenv', 'PGPASSWORD'),
  );
  const settings = await new Visitor(copy.url()).api('/api/public-settings');
  check(
    'it is still a self-hosted copy, and sign-up is open only for the first account',
    { selfHosted: true, firstAccount: true },
    { selfHosted: settings.data?.selfHosted, firstAccount: settings.data?.firstAccount },
  );
  await checkDoctorHidesValues(copy, [key, password]);
  if (options['skip-browsers']) return;
  // Without a second try: the first test makes the only account.
  const args = ['playwright', 'test', 'e2e/self-host.spec.ts', '--project=chromium', '--retries=0'];
  const { code, text } = await run('npx', args, {
    cwd: ROOT,
    env: { ...process.env, E2E_SELF_HOST: '1', BASE_URL: copy.url() },
  });
  console.log(text);
  check('e2e/self-host.spec.ts passes', 0, code);
}

// ── The upgrade ────────────────────────────────────────────────────────────

async function getFromGitHub(url) {
  const token = process.env.GITHUB_TOKEN;
  const response = await fetch(url, {
    headers: token ? { authorization: `Bearer ${token}` } : {},
    signal: AbortSignal.timeout(30_000),
  });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`${url} answered ${response.status}`);
  return response.text();
}

/** The tag of the last release. A release candidate is not one. */
async function lastRelease() {
  const text = await getFromGitHub(`https://api.github.com/repos/${REPOSITORY}/releases/latest`);
  return text && JSON.parse(text).tag_name;
}

async function upgrade(copy) {
  await start(copy, `version ${copy.env.GENREADY_VERSION} starts`);
  const account = newAccount();
  const visitor = new Visitor(copy.url());
  await createFirstAccount(visitor, account);
  const data = await addData(copy, visitor);
  copy.use(VERSION, composeText);
  const seconds = await start(copy, `the start command brings it to ${VERSION}`);
  note('Start after the upgrade', `${seconds} seconds`);
  await checkData(copy, visitor, account, data);
  await scan(visitor);
}

async function upgradeScenario() {
  const picked = options['upgrade-from']
    ? { from: options['upgrade-from'] }
    : pickUpgrade(await lastRelease(), VERSION);
  if (picked.skip) {
    console.log(`\n== The upgrade from the last release\nskip  not tested: ${picked.skip}`);
    note('Upgrade', `not tested, ${picked.skip}`);
    return;
  }
  const { from } = picked;
  const file = `https://raw.githubusercontent.com/${REPOSITORY}/v${from}/docker-compose.yml`;
  const oldText = await getFromGitHub(file);
  if (!oldText) throw new Error(`${file} does not exist`);
  await scenario(`The upgrade from ${from}`, 'upgrade', upgrade, {
    version: from,
    composeText: oldText,
  });
}

// ── The run ────────────────────────────────────────────────────────────────

async function prepare() {
  console.log('== Docker, the images and the Compose file');
  note('Docker', await docker('version', '--format', '{{.Server.Version}} on {{.Server.Arch}}'));
  note('Docker Compose', await docker('compose', 'version', '--short'));
  if (options.published) {
    const file = `https://github.com/${REPOSITORY}/releases/latest/download/docker-compose.yml`;
    composeText = await getFromGitHub(file);
    if (!composeText) throw new Error(`${file} does not exist. Is there a full release?`);
    released = (await lastRelease()).replace(/^v/, '');
  } else if (!options.version) {
    const files = ['Dockerfile', 'Dockerfile.extractor'];
    for (const [i, file] of files.entries()) {
      console.log(`      building ${IMAGES[i]} from ${file}`);
      const tag = `${IMAGES[i]}:${VERSION}`;
      await mustRun('docker', ['build', '-t', tag, '-f', file, '.'], { cwd: ROOT, seconds: 1800 });
    }
  }
  const mounted = `${ROOT}/docker-compose.yml:/compose/docker-compose.yml:ro`;
  const config = ['/docker-compose', '-f', '/compose/docker-compose.yml', 'config', '--quiet'];
  const oldest = await run('docker', ['run', '--rm', '-v', mounted, OLDEST_COMPOSE, ...config]);
  check('Docker Compose 2.24.0 accepts the file', '0', `${oldest.code || '0'}`);
  if (oldest.code) console.log(oldest.text);
}

async function noteImages() {
  for (const image of [...IMAGES.map((name) => `${name}:${VERSION}`), 'postgres:16-alpine']) {
    const { code, out } = await run('docker', ['image', 'inspect', '-f', '{{.Size}}', image]);
    if (code === 0) note(`Size on disk of ${image}`, sizeText(Number(out)));
  }
  if (!/^\d/.test(VERSION)) return;
  const line = ['node', '-p', "require('./package.json').version"];
  const { text } = await run('docker', ['run', '--rm', `${IMAGES[0]}:${VERSION}`, ...line]);
  check('the image has the version of the release', VERSION, text);
}

function summary() {
  const table = numbers.map(([what, value]) => `| ${what} | ${value} |`).join('\n');
  const result = failures.length
    ? `${failures.length} checks failed:\n${failures.map((what) => `- ${what}`).join('\n')}`
    : 'All checks passed.';
  console.log(`\n== Result\n${result}`);
  if (process.env.GITHUB_STEP_SUMMARY) {
    appendFileSync(
      process.env.GITHUB_STEP_SUMMARY,
      `## Stack test (${process.arch})\n\n${result}\n\n| What | Measured |\n|---|---|\n${table}\n`,
    );
  }
}

try {
  await prepare();
  if (!DOCS_ONLY) {
    await scenario('A new copy without a .env file', 'new', newCopy);
    await noteImages();
    await scenario('A copy with .env.example as its .env file', 'env', copyWithEnvFile);
  }
  await scenario('The commands of the README and of the guide', 'docs', (copy) =>
    followGuide(copy, released),
  );
  await scenario('Backup and restore with the commands of the guide', 'backup', backupAndRestore);
  if (!DOCS_ONLY) await upgradeScenario();
} catch (err) {
  console.log(`FAIL  ${err.message}`);
  failures.push(err.message.split('\n')[0]);
}
summary();
process.exit(failures.length ? 1 : 0);
