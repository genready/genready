/** The visitors of a load check: people who open pages, and people who wait for a scan. */
import { randomUUID } from 'node:crypto';
import http from 'node:http';
import { performance } from 'node:perf_hooks';
import { setTimeout as sleep } from 'node:timers/promises';
import { ARTICLES, articleSlug } from './load-copy.mjs';
import { refusePublicHost } from './load-tools.mjs';

const TIMEOUT_MS = 30_000;
/** A page of a scan asks again after this time (client/src/lib/report-prefetch.ts). */
export const POLL_MS = 3000;
const BROWSER_ACCEPTS = 'gzip, deflate, br';
/** Only a text in the requests. Nothing goes there. */
const CLOUD = 'https://genready.ai';
const ENDED = ['complete', 'failed', 'cancelled'];

// ── One request ────────────────────────────────────────────────────────────

/** Keeps its connections, as browsers do. */
export class Client {
  constructor(base, { keepAlive = true } = {}) {
    refusePublicHost(base);
    this.base = base;
    this.agent = new http.Agent({ keepAlive, maxFreeSockets: 512 });
  }

  /** Never throws. `error` says why there is no answer. */
  async ask(url, options = {}) {
    const from = performance.now();
    let answer = await this.once(url, options);
    // The server closed a connection that nobody used. A proxy asks again too.
    if (answer.closed && !options.method) answer = await this.once(url, options);
    return { ...answer, ms: performance.now() - from };
  }

  once(url, { method = 'GET', headers = {}, json, keep = false, timeout = TIMEOUT_MS } = {}) {
    const body = json && JSON.stringify(json);
    return new Promise((resolve) => {
      const request = http.request(new URL(url, this.base), {
        method,
        agent: this.agent,
        headers: {
          ...headers,
          ...(body && {
            'content-type': 'application/json',
            'content-length': Buffer.byteLength(body),
          }),
        },
        signal: AbortSignal.timeout(timeout),
      });
      request.on('error', (err) => {
        const late = err.name === 'AbortError' || err.name === 'TimeoutError';
        const error = late ? `no answer in ${timeout / 1000} seconds` : (err.code ?? err.message);
        resolve({ error, closed: request.reusedSocket && err.code === 'ECONNRESET' });
      });
      request.on('response', (response) => {
        const parts = [];
        let bytes = 0;
        response.on('data', (part) => {
          bytes += part.length;
          if (keep) parts.push(part);
        });
        response.on('error', (err) => resolve({ error: err.code ?? err.message }));
        response.on('end', () => {
          const { statusCode: status, headers: got } = response;
          resolve({ status, headers: got, bytes, text: Buffer.concat(parts).toString('utf8') });
        });
      });
      request.end(body || undefined);
    });
  }

  close() {
    this.agent.destroy();
  }
}

/** Another private address for each visitor. Caddy names the visitor in this header. */
export const visitorAddress = (n) => `10.${(n >> 16) & 255}.${(n >> 8) & 255}.${n & 255}`;

let visitors = 0;

/** A browser: its own address, its own session, and the files that it has already. */
export class Visitor {
  constructor(client) {
    visitors++;
    this.client = client;
    this.files = new Set();
    this.headers = {
      'x-forwarded-for': visitorAddress(visitors),
      'x-forwarded-proto': 'https',
      'x-session-id': randomUUID(),
      'user-agent': 'Mozilla/5.0 (X11; Linux x86_64) GenReady load check',
    };
  }

  /** Most answers go out compressed, and that is work for the server. */
  get(url, accept = BROWSER_ACCEPTS) {
    return this.client.ask(url, { headers: { ...this.headers, 'accept-encoding': accept } });
  }

  plain(url) {
    return this.client.ask(url, { headers: this.headers, keep: true });
  }

  /** A browser names its page. Without that, the app takes notes about an attack. */
  post(url, json, headers = {}) {
    const all = { ...this.headers, origin: CLOUD, referer: `${CLOUD}/`, ...headers };
    return this.client.ask(url, { method: 'POST', headers: all, json, keep: true });
  }

  /** As the page sends it: with the token and the cookies that came with it. */
  async startScan(url) {
    const token = await this.plain('/api/csrf-token');
    if (token.status !== 200) return token;
    const cookies = (token.headers['set-cookie'] ?? []).map((line) => line.split(';')[0]);
    return this.post(
      '/api/analyze',
      { url },
      { cookie: cookies.join('; '), 'x-csrf-token': JSON.parse(token.text).csrfToken },
    );
  }
}

/** Why an answer is not what the visitor wanted, or undefined. */
export const problemOf = ({ error, status }, allowed = [200]) =>
  error ?? (allowed.includes(status) ? undefined : `status ${status}`);

// ── The pages ──────────────────────────────────────────────────────────────

const ME = { url: '/api/auth/user', allowed: [200, 401] };
const event = (name) => ({ url: '/api/events', json: { event: name, data: { path: '/' } } });

/**
 * What each page asks for after its HTML. `rendered`: the server must send the
 * finished text. When its render fails, it sends an empty page with status 200.
 */
export const PAGES = {
  home: { path: '/', rendered: true, data: [ME, { url: '/api/stats' }, event('page_view')] },
  pricing: { path: '/pricing', rendered: true, data: [ME] },
  article: { rendered: true, data: [ME] },
  help: { rendered: true, data: [ME] },
  report: { rendered: false, data: [ME, { url: '/api/usage' }, event('report_viewed')] },
  health: { path: '/health', rendered: false, data: [] },
};

/** One second with 20 page views. After a post that many people read, most open the home page. */
export const SECOND = (
  'home article home pricing help home report home article home ' +
  'help pricing home report article home help home pricing health'
).split(' ');

/** The JavaScript and CSS files that a page names. */
export const filesOf = (html) => [
  ...new Set(
    [...html.matchAll(/(?:src|href)="(\/assets\/[^"]+\.(?:js|css))"/g)].map(([, url]) => url),
  ),
];

/**
 * Hands out the articles of one kind. A new one comes at fixed times during the
 * whole run, so there are always some pages that the server must render first.
 * The rest was open before, and comes from the cache of the server. The last
 * article is never here: the check before the load opens it.
 */
export class Shelf {
  constructor(category, runMs, count = ARTICLES[category] - 1) {
    this.category = category;
    this.count = count;
    this.every = runMs / count;
    this.opened = 0;
    this.repeats = 0;
  }

  next(elapsedMs) {
    const out = Math.min(this.count, 1 + Math.floor(elapsedMs / this.every));
    const first = this.opened < out;
    const n = first ? ++this.opened : 1 + (this.repeats++ % this.opened);
    return { path: `/${this.category}/${articleSlug(this.category, n)}`, first };
  }
}

/** Opens pages at fixed times, whether the server is fast or not, as people do. */
export class Readers {
  /**
   * To find out what costs memory, a run can leave parts out. `plan`: the pages of
   * a second. `accept`: the compressions for pages and data. `acceptFiles`: the
   * same for files. `atOnce`: how many files a visitor loads at the same time.
   * `health`: another client for /health, as the watchdog does not use the proxy.
   */
  constructor({ client, reportId, files, runMs, ...parts }) {
    this.client = client;
    this.health = parts.health ?? client;
    this.plan = parts.plan ?? SECOND;
    this.accept = parts.accept ?? BROWSER_ACCEPTS;
    this.acceptFiles = parts.acceptFiles ?? this.accept;
    this.atOnce = parts.atOnce ?? Infinity;
    this.reportId = reportId;
    /** The files of each kind of page, so nobody reads HTML during the run. */
    this.files = files;
    this.shelves = { article: new Shelf('blog', runMs), help: new Shelf('help', runMs) };
    this.answers = {};
    this.late = [];
    this.recent = [];
  }

  note(name, at, ms, error) {
    (this.answers[name] ??= []).push({ at, ms, error });
  }

  /** Every second view comes from somebody who opened a page 2 seconds ago. */
  visitor(i) {
    if (i % 2 === 1 && this.recent.length >= 20) return this.recent.shift();
    const visitor = new Visitor(this.client);
    this.recent.push(visitor);
    return visitor;
  }

  pick(kind, elapsedMs) {
    if (kind === 'report') return { path: `/report/${this.reportId}`, name: 'report' };
    if (!this.shelves[kind]) return { path: PAGES[kind].path, name: kind };
    const { path, first } = this.shelves[kind].next(elapsedMs);
    return { path, name: `${kind}, ${first ? 'not cached' : 'cached'}` };
  }

  /** `planned` is the moment when the visitor clicked: a late start counts as waiting. */
  async view(i, kind, planned, elapsedMs) {
    const { path, name } = this.pick(kind, elapsedMs);
    const visitor = kind === 'health' ? new Visitor(this.health) : this.visitor(i);
    const at = Date.now();
    this.late.push(performance.now() - planned);
    const page = await visitor.get(path, this.accept);
    let error = problemOf(page);
    if (!error && PAGES[kind].rendered && !page.headers.link) {
      error = 'the page came without its text';
    }
    // The page of a report is empty until its data is there.
    if (!error && kind === 'report') error = await this.report(visitor, at);
    this.note(name, at, performance.now() - planned, error);
    if (page.error || kind === 'health') return;
    await Promise.all([this.loadFiles(visitor, kind), this.loadData(visitor, kind)]);
  }

  async report(visitor, at) {
    const url = `/api/report/${this.reportId}`;
    const answers = await Promise.all(
      [`${url}/status`, url].map((each) => visitor.get(each, this.accept)),
    );
    this.note('  data of a report', at, answers[1].ms, problemOf(answers[1]));
    return answers.map((answer) => problemOf(answer)).find(Boolean);
  }

  async loadFiles(visitor, kind) {
    const missing = this.files[kind].filter((file) => !visitor.files.has(file));
    for (const file of missing) visitor.files.add(file);
    const loadNext = async () => {
      for (let file = missing.shift(); file; file = missing.shift()) {
        const at = Date.now();
        const answer = await visitor.get(file, this.acceptFiles);
        this.note('  file (js, css)', at, answer.ms, problemOf(answer));
      }
    };
    await Promise.all(Array.from({ length: Math.min(this.atOnce, missing.length) }, loadNext));
  }

  async loadData(visitor, kind) {
    await Promise.all(
      PAGES[kind].data.map(async ({ url, json, allowed }) => {
        const at = Date.now();
        const answer = await (json ? visitor.post(url, json) : visitor.get(url, this.accept));
        this.note(`  ${url}`, at, answer.ms, problemOf(answer, allowed ?? [200, 202, 204]));
      }),
    );
  }

  /** The page views, without the files and the data. */
  get views() {
    return Object.entries(this.answers)
      .filter(([name]) => !name.startsWith('  '))
      .flatMap(([, answers]) => answers);
  }

  /** `stop` is an AbortSignal, for an app that has ended. */
  async run({ perSecond, runMs, stop }) {
    const gap = 1000 / perSecond;
    const start = performance.now();
    const open = [];
    for (let i = 0; i * gap < runMs && !stop.aborted; i++) {
      const planned = start + i * gap;
      const wait = planned - performance.now();
      if (wait > 0) await sleep(wait);
      open.push(this.view(i, this.plan[i % this.plan.length], planned, i * gap));
    }
    await Promise.all(open);
  }
}

/** Asks for a page that costs its server nothing. When this is slow, the generator is. */
export async function runControl({ client, runMs, stop }) {
  const answers = [];
  const end = Date.now() + runMs;
  while (Date.now() < end && !stop.aborted) {
    const at = Date.now();
    const answer = await client.ask('/control');
    answers.push({ at, ms: answer.ms, error: problemOf(answer) });
    await sleep(500);
  }
  return answers;
}

// ── The scans ──────────────────────────────────────────────────────────────

/**
 * One visitor who starts a scan and keeps its page open. Never throws. Before
 * the scan has a report, the status is not `complete`.
 */
export async function scanSite({ client, host, stop, poll = POLL_MS, note = () => {} }) {
  const visitor = new Visitor(client);
  const url = `http://${host}/`;
  const from = Date.now();
  const started = await visitor.startScan(url);
  note('  start of a scan', from, started.ms, problemOf(started));
  if (problemOf(started)) {
    const why = `did not start: ${problemOf(started)} ${(started.text ?? '').slice(0, 200)}`;
    return { host, status: 'refused', error: why };
  }
  const id = JSON.parse(started.text).jobId;
  let status = 'not finished';
  while (!stop.aborted) {
    await sleep(poll, undefined, { signal: stop }).catch(() => {});
    if (stop.aborted) break;
    const at = Date.now();
    const answer = await visitor.plain(`/api/report/${id}/status`);
    note('  status of a scan', at, answer.ms, problemOf(answer));
    if (problemOf(answer)) continue;
    const state = JSON.parse(answer.text).status;
    if (!ENDED.includes(state)) continue;
    status = state;
    await visitor.get(`/api/report/${id}`);
    break;
  }
  return { host, id, status };
}
