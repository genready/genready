/** The copy of GenReady that scripts/load-check.mjs tests: like the cloud, with a limit. */
import { randomBytes } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');

/**
 * The network of the scanned pages. The app refuses to scan a private address,
 * and it must, so the pages get addresses that it accepts as public. This range
 * is reserved for a protocol (AMT, RFC 7450), so no website is there. The
 * network has no way out: the addresses lead only to the container of the pages.
 */
export const PAGES_SUBNET = '192.52.193.0/24';
/** Fixed, so that the proxy asks no name server, as in the cloud. */
const APP_ADDRESS = '192.52.193.250';
const PROXY_IMAGE =
  'caddy:2.11.7-alpine@sha256:e70b164da81ef698b3ad19af799ea6086ce6d9e48ed4079eb9fe26f6fbf14ee5';

/** What ecosystem.config.cjs sets for the cloud. A test compares both. */
export const CLOUD = { SELF_HOSTED: '0', SSR_ROUTES: '*', SECTION_ANALYSIS: 'on' };

/**
 * Node gives itself less memory in a container with a limit. The cloud runs on
 * a host with 8 GB, and this is what Node takes there.
 */
export const HEAP_MB = 2048;
/**
 * When the server has this much memory, the probe writes what it knows (MB). The
 * second one is close to the limit, where the kernel can end the server.
 */
const writeAt = (memoryMb) =>
  [0.65, 0.88].map((part) => Math.round(part * Math.min(memoryMb, 1400)));

/** The CPUs of the app, and the ones of everything else. */
export const cpuSets = (cpus) => {
  const own = Math.ceil(cpus);
  return { app: own === 1 ? '0' : `0-${own - 1}`, rest: `${own}-${own + 1}` };
};

/**
 * Goes over docker-compose.yml. `hosts` are the names of the scanned sites.
 * `arenas`: how many pools of memory the C library keeps for its threads.
 * JSON, because Docker Compose reads it too.
 */
export function loadOverride({ hosts, cpus, memoryMb, out, image, ...parts }) {
  const { heapMb = HEAP_MB, arenas, jobs, listHeap = false } = parts;
  const { app, rest } = cpuSets(cpus);
  const secret = () => randomBytes(32).toString('hex');
  const logging = { driver: 'json-file', options: { 'max-size': '200m', 'max-file': '2' } };
  return JSON.stringify({
    services: {
      app: {
        environment: {
          ...CLOUD,
          // The cloud stops without these. They live as long as this run.
          JWT_SECRET: secret(),
          SESSION_SECRET: secret(),
          CSRF_SECRET: secret(),
          WEBHOOK_ENCRYPTION_KEY: secret(),
          LOAD_PROBE_FOLDER: '/load/out',
          LOAD_PROBE_WRITE_AT_MB: writeAt(memoryMb).join(','),
          ...(listHeap && { LOAD_PROBE_HEAP: '1' }),
          ...(jobs && { MAX_CONCURRENT_JOBS: String(jobs) }),
          ...(arenas && { MALLOC_ARENA_MAX: String(arenas) }),
        },
        command: [
          'node',
          `--max-old-space-size=${heapMb}`,
          '--import=/load/probe.mjs',
          'dist/index.js',
        ],
        volumes: [`${ROOT}/scripts/load-probe.mjs:/load/probe.mjs:ro`, `${out}:/load/out`],
        cpus,
        cpuset: app,
        mem_limit: `${memoryMb}m`,
        // The same number: no swap.
        memswap_limit: `${memoryMb}m`,
        networks: { default: {}, pages: { ipv4_address: APP_ADDRESS } },
        // A crash must stay visible.
        restart: 'no',
        logging,
      },
      db: {
        cpuset: rest,
        // Postgres runs these files at its first start. A self-hosted copy makes
        // its tables itself, but the cloud does not.
        volumes: [`${ROOT}/migrations/selfhost:/docker-entrypoint-initdb.d:ro`],
      },
      extractor: { cpuset: rest },
      pages: {
        image,
        command: ['node', '/load/pages.mjs', '80'],
        user: '0:0',
        volumes: [`${ROOT}/scripts/load-pages.mjs:/load/pages.mjs:ro`],
        cpuset: rest,
        networks: { default: {}, pages: { aliases: hosts } },
        healthcheck: {
          test: ['CMD', 'curl', '-fsS', '-o', '/dev/null', 'http://127.0.0.1/control'],
          interval: '5s',
          timeout: '5s',
          retries: 10,
        },
        logging,
      },
      proxy: {
        image: PROXY_IMAGE,
        environment: { APP_ADDRESS: `${APP_ADDRESS}:5000` },
        volumes: [`${ROOT}/scripts/load-Caddyfile:/etc/caddy/Caddyfile:ro`],
        cpuset: rest,
        ports: ['127.0.0.1:${GENREADY_PROXY_PORT}:80'],
        networks: ['default', 'pages'],
        logging,
      },
    },
    networks: { pages: { internal: true, ipam: { config: [{ subnet: PAGES_SUBNET }] } } },
  });
}

// ── Articles ───────────────────────────────────────────────────────────────

export const ARTICLES = { blog: 60, help: 40 };
export const articleSlug = (category, n) => `load-check-${category}-${n}`;

/** Published articles of about 12 KB, each with its own text. */
export function seedArticles() {
  const rows = Object.entries(ARTICLES).map(
    ([category, count]) => `
INSERT INTO articles (title, slug, content, excerpt, category, status, published_at)
SELECT 'Load check article ' || n, 'load-check-${category}-' || n,
  (SELECT string_agg('<h2>Part ' || part || ' of article ' || n || '</h2><p>'
      || repeat('Search engines read the text of a page, and article ' || n || ' says why. ', 6)
      || '</p><ul><li>First point ' || md5(n || '-' || part) || '</li><li>Second point</li></ul>',
      '' ORDER BY part)
    FROM generate_series(1, 20) AS part),
  'What article ' || n || ' says in one sentence.', '${category}', 'published', NOW()
FROM generate_series(1, ${count}) AS n;`,
  );
  return rows.join('\n');
}

/** All scans as one JSON text. The times are in milliseconds. */
export const SCAN_ROWS = `
SELECT COALESCE(json_agg(json_build_object(
  'id', id, 'url', url, 'status', status, 'error', error_message,
  'created', extract(epoch FROM created_at) * 1000,
  'started', (deterministic_data->>'_analysisStartTime')::numeric,
  'ended', (deterministic_data->>'_analysisEndTime')::numeric,
  'extractor', deterministic_data->>'extraction_method',
  'stages', deterministic_data->'_stageTiming')), '[]') FROM analysis_reports`;

// ── Watching the app from outside ──────────────────────────────────────────

const read = (file) => readFileSync(file, 'utf8');
/** The kernel counts the CPU time of a process in 1/100 seconds. */
const TICKS = 100;

/** "name value" lines, as the files of a control group have them. */
export const readFields = (text) =>
  Object.fromEntries(
    [...text.matchAll(/^(\S+) (\d+)$/gm)].map(([, name, value]) => [name, Number(value)]),
  );

/** The CPU time of a process in seconds, from /proc/<pid>/stat. The name can have spaces. */
export function processSeconds(stat) {
  const fields = stat.slice(stat.lastIndexOf(')') + 2).split(' ');
  return (Number(fields[11]) + Number(fields[12])) / TICKS;
}

/** True for the server itself, not for the program that starts it. */
export function isServer(commandLine) {
  const [program = '', ...args] = commandLine.split('\0');
  return path.basename(program) === 'node' && args.includes('dist/index.js');
}

/**
 * How often a new connection found the queue of a server full. The kernel drops
 * it without a word, and the other side tries again after 1, 2, 4 seconds.
 */
export function queueFull(netstat) {
  const [names, numbers] = netstat
    .split('\n')
    .filter((line) => line.startsWith('TcpExt:'))
    .map((line) => line.split(' '));
  return Number(numbers[names.indexOf('ListenOverflows')]);
}

/**
 * Reads the files of the kernel about the container, so it takes nothing from
 * the CPUs of the app. `pid` is the first process of the container.
 */
export class Watch {
  constructor(pid) {
    const group = /^0::(.*)$/m.exec(read(`/proc/${pid}/cgroup`))[1];
    this.group = path.join('/sys/fs/cgroup', group);
    const ids = read(`${this.group}/cgroup.procs`).trim().split('\n');
    this.server = ids.find((id) => {
      try {
        return isServer(read(`/proc/${id}/cmdline`));
      } catch {
        // A process of the browser that has just ended.
        return false;
      }
    });
    if (!this.server) throw new Error('There is no server process in the container of the app.');
    this.samples = [];
  }

  /** Returns null when the server has ended. */
  look() {
    try {
      const memory = readFields(read(`${this.group}/memory.stat`));
      const cpu = readFields(read(`${this.group}/cpu.stat`));
      const events = readFields(read(`${this.group}/memory.events`));
      const status = read(`/proc/${this.server}/status`);
      const sample = {
        at: Date.now(),
        // Without the files that the kernel keeps in memory and can drop.
        memory: memory.anon + memory.shmem,
        server: Number(/^VmRSS:\s+(\d+)/m.exec(status)[1]) * 1024,
        cpuSeconds: cpu.usage_usec / 1e6,
        serverSeconds: processSeconds(read(`/proc/${this.server}/stat`)),
        heldBackSeconds: (cpu.throttled_usec ?? 0) / 1e6,
        killed: events.oom_kill,
        processes: readdirSync(`/proc/${this.server}/task`).length,
        queueFull: queueFull(read(`/proc/${this.server}/net/netstat`)),
      };
      this.samples.push(sample);
      return sample;
    } catch {
      return null;
    }
  }
}
