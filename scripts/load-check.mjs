/**
 * Does a wave of free scans, as after a post that many people read, slow the
 * cloud down? This starts a copy of GenReady in Docker that runs like the cloud,
 * with a limit for CPU and memory. Then 100 visitors start a scan, and others
 * open 20 pages a second for 10 minutes.
 *
 *   node scripts/load-check.mjs --version load-check    uses images that exist
 *
 * It needs Linux, Docker with Compose, 2 CPUs more than the app gets, and the
 * two images (.github/workflows/load-check.yml builds them). It sends load only
 * to the copy that it started itself, and no request leaves for another site.
 *
 * Exit code 0: passed. 1: failed. 2: the run says nothing, for example because
 * the load generator was too slow.
 */
import { createHash } from 'node:crypto';
import {
  appendFileSync,
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { availableParallelism, cpus as cpuList } from 'node:os';
import path from 'node:path';
import { monitorEventLoopDelay } from 'node:perf_hooks';
import { setTimeout as sleep } from 'node:timers/promises';
import { parseArgs } from 'node:util';
import {
  ARTICLES,
  articleSlug,
  cpuSets,
  HEAP_MB,
  loadOverride,
  SCAN_ROWS,
  seedArticles,
  Watch,
} from './load-copy.mjs';
import { hostOf, siteHosts } from './load-pages.mjs';
import { sections, shortResult } from './load-report.mjs';
import {
  judge,
  logProblems,
  milliseconds,
  MINUTE_HEAD,
  minuteRow,
  seconds,
  table,
} from './load-tools.mjs';
import {
  Client,
  filesOf,
  PAGES,
  problemOf,
  Readers,
  runControl,
  scanSite,
  Visitor,
} from './load-visitors.mjs';
import { Copy, docker, mustRun } from './stack-copy.mjs';

const { values: options } = parseArgs({
  options: {
    version: { type: 'string', default: 'load-check' },
    minutes: { type: 'string', default: '10' },
    scans: { type: 'string', default: '100' },
    views: { type: 'string', default: '20' },
    cpus: { type: 'string', default: '2' },
    memory: { type: 'string', default: '1400' },
    port: { type: 'string', default: '3940' },
    out: { type: 'string', default: 'load-check-results' },
    name: { type: 'string', default: 'as in the cloud' },
    // To find a cause: --scans 0 or --views 0 leave one part out, and these change
    // how the visitors load. --at-once 0: they load no files.
    accept: { type: 'string', default: 'gzip, deflate, br' },
    'accept-files': { type: 'string' },
    'at-once': { type: 'string', default: 'Infinity' },
    // The list of what is in the heap costs a garbage collection on the way.
    'list-heap': { type: 'boolean', default: false },
    'heap-limit': { type: 'string', default: String(HEAP_MB) },
    arenas: { type: 'string' },
    // How many scans run at the same time, and which kinds of pages they read.
    jobs: { type: 'string' },
    kinds: { type: 'string' },
    // real: pages as big as those of real websites. big: the hard case.
    mix: { type: 'string', default: 'real' },
    // Only prints how fast one CPU of this computer is, to compare computers.
    speed: { type: 'boolean', default: false },
  },
});

/** The watchdog of the cloud restarts the app when /health takes too long. */
const HEALTH_LIMIT_MS = 5000;
/** The app itself fails a scan that waited 30 minutes. */
const SCANS_LIMIT_MS = 30 * 60_000;
const SCANS_A_SECOND = 20;
/** Does the memory go back when nobody asks for anything? */
const QUIET_MS = 20_000;
const IMAGE = 'ghcr.io/genready/genready';
const ROOT = path.resolve(import.meta.dirname, '..');

const runMs = Number(options.minutes) * 60_000;
const cpus = Number(options.cpus);
const out = path.resolve(options.out);
const outFile = (name) => path.join(out, name);
/** What scripts/load-probe.mjs writes. */
const PROBE_FILES = /^(event-loop\.jsonl|app-\d\.cpuprofile|memory-\d\.json)$/;
const summary = [];

/** For the log and for the summary of the workflow. */
function print(title, text) {
  console.log(`\n== ${title}\n${text}`);
  summary.push(`### ${title}\n\n${text}`);
}

/** A fixed piece of work on one CPU, in milliseconds. */
function speed() {
  const from = performance.now();
  let text = '';
  for (let i = 0; i < 400_000; i++) {
    text = createHash('sha256').update(JSON.stringify({ i, text })).digest('hex');
  }
  return Math.round(performance.now() - from);
}

// ── Before the load ────────────────────────────────────────────────────────

async function checkComputer() {
  const needed = Math.ceil(cpus) + 2;
  if (process.platform !== 'linux') throw new Error('The load check reads Linux files. Use Linux.');
  if (!(cpus > 0 && runMs > 0)) throw new Error('--cpus and --minutes must be more than 0.');
  if (availableParallelism() < needed) {
    throw new Error(
      `The load check needs ${needed} CPUs: ${Math.ceil(cpus)} for the app and 2 for the rest. This computer has ${availableParallelism()}.`,
    );
  }
  // The generator must not take CPU time from the app. All its programs inherit this.
  await mustRun('taskset', ['-a', '-c', '-p', cpuSets(cpus).rest, String(process.pid)]);
  const shared = '/sys/devices/system/cpu/cpu0/topology/thread_siblings_list';
  return [
    ['Docker', await docker('version', '--format', '{{.Server.Version}} on {{.Server.Arch}}')],
    ['Processor', `${cpuList()[0].model}, ${availableParallelism()} CPUs`],
    ['CPUs on the first core', existsSync(shared) ? readFileSync(shared, 'utf8').trim() : '-'],
    ['Fixed work on one CPU', `${speed()} ms (compare with --speed on another computer)`],
    ['The app gets', `${cpus} CPUs (${cpuSets(cpus).app}) and ${options.memory} MB`],
    [
      'Load',
      `${options.scans} scans (mix: ${options.mix}), ${options.views} page views a second, ${options.minutes} min`,
    ],
  ];
}

function makeCopy(hosts) {
  mkdirSync(out, { recursive: true });
  // The app in the container is another user.
  chmodSync(out, 0o777);
  // The app adds to the first one, and the second one would look like a new profile.
  for (const old of readdirSync(out).filter((name) => PROBE_FILES.test(name))) rmSync(outFile(old));
  const copy = new Copy({
    name: 'load',
    port: options.port,
    version: options.version,
    composeText: readFileSync(path.join(ROOT, 'docker-compose.yml'), 'utf8'),
  });
  copy.env.GENREADY_PROXY_PORT = String(Number(options.port) + 1);
  const image = `${IMAGE}:${options.version}`;
  const limits = {
    cpus,
    memoryMb: Number(options.memory),
    heapMb: Number(options['heap-limit']),
    arenas: options.arenas,
    jobs: options.jobs,
    listHeap: options['list-heap'],
  };
  copy.write('docker-compose.override.yml', loadOverride({ hosts, ...limits, out, image }));
  return copy;
}

const scanRows = async (copy) => JSON.parse(await copy.sql(SCAN_ROWS));

/** Proves that a scan and the browser work here, and gives the report that visitors open. */
async function firstScans(copy, client) {
  const stop = AbortSignal.timeout(180_000);
  const ids = {};
  for (const kind of ['normal', 'javascript']) {
    const { id, status, error } = await scanSite({ client, host: hostOf('first', kind), stop });
    const row = (await scanRows(copy)).find((scan) => scan.id === id);
    if (status !== 'complete') {
      throw new Error(`The first scan (${kind}) is ${status}: ${error ?? row?.error ?? ''}`);
    }
    ids[kind] = row;
  }
  if (!ids.javascript.stages['Browser Render']) throw new Error('The browser did not render.');
  const { started, ended, extractor } = ids.normal;
  console.log(`      a scan takes ${seconds(ended - started)}, the text comes from: ${extractor}`);
  return ids.normal.id;
}

/** Opens every kind of page once. Gives the files of each. */
async function firstPages(client, reportId) {
  const files = {};
  const paths = {
    // Nobody opens this one later (Shelf), so all others are new for the server.
    article: `/blog/${articleSlug('blog', ARTICLES.blog)}`,
    help: `/help/${articleSlug('help', ARTICLES.help)}`,
    report: `/report/${reportId}`,
  };
  const lines = [];
  for (const [kind, { path: fixed, rendered }] of Object.entries(PAGES)) {
    const url = fixed ?? paths[kind];
    const page = await new Visitor(client).plain(url);
    if (problemOf(page)) throw new Error(`${url} does not open: ${problemOf(page)}`);
    if (rendered && !page.headers.link) throw new Error(`The server does not render ${url}.`);
    files[kind] = filesOf(page.text);
    if (kind !== 'health' && !files[kind].length) throw new Error(`${url} names no files.`);
    lines.push([
      url,
      milliseconds(page.ms),
      `${Math.round(page.bytes / 1024)} KB`,
      files[kind].length,
    ]);
  }
  print(
    'The first view of each page, before the load',
    table(['Page', 'Time', 'Size', 'Files'], lines),
  );
  return files;
}

// ── The load ───────────────────────────────────────────────────────────────

const readLoop = () => {
  if (!existsSync(outFile('event-loop.jsonl'))) return [];
  const lines = readFileSync(outFile('event-loop.jsonl'), 'utf8').split('\n');
  // The last line can be half written.
  return lines.slice(0, -1).map((line) => JSON.parse(line));
};

async function whyEnded(copy) {
  const format = 'exit code {{.State.ExitCode}}, out of memory: {{.State.OOMKilled}}';
  return `the server ended: ${await copy.inspect('app', format).catch((err) => err.message)}`;
}

async function load({ copy, client, control, health, hosts, reportId, files }) {
  const pid = await copy.inspect('app', '{{.State.Pid}}');
  const watch = new Watch(pid);
  const end = new AbortController();
  const restarts = [];
  const { accept, 'accept-files': acceptFiles, 'at-once': atOnce } = options;
  // Without page views, somebody still has to ask if the app is there.
  const perSecond = Number(options.views) || 1;
  const plan = Number(options.views) ? undefined : ['health'];
  const how = { plan, accept, acceptFiles, atOnce: Number(atOnce) };
  const readers = new Readers({ client, health, reportId, files, runMs, ...how });
  const own = monitorEventLoopDelay({ resolution: 10 });
  own.enable();
  const cpuBefore = process.cpuUsage();
  const from = Date.now();
  const scanEnds = [];
  const picture = () => ({
    from,
    views: readers.views,
    samples: watch.samples,
    loop: readLoop(),
    scanEnds,
  });

  const watching = (async () => {
    for (let minute = 0; !end.signal.aborted; await sleep(1000)) {
      if (!watch.look()) {
        restarts.push(await whyEnded(copy));
        end.abort();
      } else if (Date.now() - from >= (minute + 1) * 60_000) {
        const cells = minuteRow(minute++, picture());
        console.log(cells.map((cell, i) => `${MINUTE_HEAD[i]} ${cell}`).join(' | '));
      }
    }
  })();

  const note = readers.note.bind(readers);
  const scanning = Promise.all(
    hosts.map(async (host, i) => {
      await sleep((i * 1000) / SCANS_A_SECOND);
      const scan = await scanSite({ client, host, stop: end.signal, note });
      scanEnds.push(Date.now());
      return scan;
    }),
  );
  const [controlAnswers] = await Promise.all([
    runControl({ client: control, runMs, stop: end.signal }),
    readers.run({ perSecond, runMs, stop: end.signal }),
  ]);
  const cpu = process.cpuUsage(cpuBefore);
  const generator = {
    cpus: (cpu.user + cpu.system) / 1000 / (Date.now() - from),
    longestBlock: own.max / 1e6,
  };
  console.log('      the page views are over, waiting for the last scans');
  const limit = setTimeout(() => end.abort(), Math.max(0, SCANS_LIMIT_MS - runMs));
  const scans = await scanning;
  clearTimeout(limit);
  if (!end.signal.aborted) await sleep(QUIET_MS);
  end.abort();
  await watching;

  return { from, scans, readers, restarts, watch, generator, controlAnswers };
}

// ── The result ─────────────────────────────────────────────────────────────

/** Stops the app and collects what is left to read. Returns the exit code. */
async function finish(copy, computer, { watch, readers, ...run }) {
  const ids = new Set(run.scans.map(({ id }) => id));
  const rows = (await scanRows(copy)).filter(({ id }) => ids.has(id));
  console.log('      stopping the app, so that it writes its CPU profile');
  await copy.must('stop', '--timeout', '90', 'app');
  // The profile belongs to the user in the container, and only that one can read it.
  const chmod = ['--entrypoint', 'chmod', `${IMAGE}:${options.version}`, '-R', 'a+rwX', '/out'];
  await docker('run', '--rm', '--user', '0:0', '-v', `${out}:/out`, ...chmod);

  // Not the start of the app, and not the first scans.
  const loop = readLoop().filter(({ at }) => at >= run.from);
  const { views, answers, late } = readers;
  const restarts = [
    ...run.restarts,
    ...(answers.health ?? [])
      .filter(({ ms, error }) => error || ms > HEALTH_LIMIT_MS)
      .map(({ ms, error }) => `/health: ${error ?? milliseconds(ms)}`),
    // Also between two requests to /health, and after the last one.
    ...loop
      .filter(({ longest }) => longest > HEALTH_LIMIT_MS)
      .map(({ longest }) => `the event loop was blocked for ${milliseconds(longest)}`),
  ];
  const ends = rows.map(({ ended }) => ended ?? Infinity);
  // The app knows the end of a scan better than a visitor who asks every 3 seconds.
  const status = new Map(rows.map((row) => [row.id, row.status]));
  const verdict = judge({
    views,
    planned: Number(options.scans),
    scans: run.scans.map((scan) => ({ ...scan, status: status.get(scan.id) ?? scan.status })),
    scansEnded: Math.max(...ends),
    restarts,
    control: run.controlAnswers,
    late,
  });
  const written = readdirSync(out).sort();
  const readAll = (pattern) =>
    written
      .filter((name) => pattern.test(name))
      .map((name) => JSON.parse(readFileSync(outFile(name), 'utf8')));
  const profiles = readAll(/^app-\d\.cpuprofile$/);
  const memories = readAll(/^memory-\d\.json$/);
  const { samples } = watch;
  const all = { ...run, views, answers, samples, loop, rows, restarts, verdict, computer };
  writeFileSync(outFile('result.json'), JSON.stringify({ options, ...all, late }));
  const about = { runMs, cpus, memoryMb: Number(options.memory), name: options.name };
  const full = { ...all, ...about, profiles, memories };
  const parts = sections(full);
  writeFileSync(outFile('short.json'), JSON.stringify(shortResult(full)));
  for (const [title, text] of parts) print(title, text);
  // The log is read from its end, so the result comes there once more.
  console.log(`\n== ${parts[0][0]}\n${parts[0][1]}`);
  return verdict.code;
}

// ── The run ────────────────────────────────────────────────────────────────

async function main() {
  const computer = await checkComputer();
  console.log(`== Computer\n${table(['What', 'Value'], computer)}`);
  const hosts = siteHosts(Number(options.scans), {
    mix: options.mix,
    only: options.kinds?.split(','),
  });
  const copy = makeCopy([...hosts, hostOf('first', 'normal'), hostOf('first', 'javascript')]);
  const proxy = `http://127.0.0.1:${copy.env.GENREADY_PROXY_PORT}`;
  const client = new Client(proxy);
  const control = new Client(proxy);
  // The watchdog of the cloud asks the app itself, each time with a new connection.
  const health = new Client(copy.url('127.0.0.1'), { keepAlive: false });
  try {
    // A run that was stopped by hand leaves its containers and volumes.
    await copy.down();
    const started = await copy.start();
    if (started.code) throw new Error(`The copy does not start:\n${started.text}`);
    console.log(`      the copy started in ${started.seconds} seconds`);
    await copy.sql(seedArticles());
    const reportId = await firstScans(copy, client);
    const files = await firstPages(client, reportId);
    console.log(`\n== The load, ${options.minutes} minutes`);
    const result = await load({ copy, client, control, health, hosts, reportId, files });
    return await finish(copy, computer, result);
  } catch (err) {
    print('The run did not work', `${err.stack}\n\n${(await copy.compose('ps', '-a')).text}`);
    for (const service of ['app', 'proxy', 'pages', 'db', 'extractor']) {
      console.log(`-- ${service}\n${await copy.logs('--tail', '150', service)}`);
    }
    return 2;
  } finally {
    const log = await copy.logs('app');
    writeFileSync(outFile('app.log'), log);
    const problems = logProblems(log).map(([text, n]) => `- ${n} x ${text}`);
    print(
      'The most frequent warnings and errors in the log of the app',
      problems.join('\n') || 'None.',
    );
    client.close();
    control.close();
    health.close();
    await copy.remove();
  }
}

if (options.speed) {
  console.log(`Fixed work on one CPU: ${speed()} ms`);
} else {
  const code = await main().catch((err) => {
    console.log(`\nThe load check did not start: ${err.message}`);
    return 2;
  });
  if (process.env.GITHUB_STEP_SUMMARY && summary.length) {
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, `## Load check\n\n${summary.join('\n\n')}\n`);
  }
  process.exit(code);
}
