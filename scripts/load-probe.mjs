/**
 * Runs inside the app of a load check, before the app itself (`node --import`).
 * Each second it writes one line: how long the event loop was blocked (nobody
 * gets an answer then), what the memory consists of, and how many answers and
 * compressions are open. The app does not know about it.
 *
 * A server without memory is killed and writes nothing. So the CPU profile and
 * the list of what is in the heap are also written on the way there.
 */
import { appendFile, appendFileSync, writeFileSync } from 'node:fs';
import { subscribe } from 'node:diagnostics_channel';
import { Session } from 'node:inspector';
import path from 'node:path';
import { isMainThread } from 'node:worker_threads';
import v8 from 'node:v8';
import zlib from 'node:zlib';

const FOLDER = process.env.LOAD_PROBE_FOLDER;
const LOOK_EVERY_MS = 20;
/** Shorter blocks are counted only as the longest of their second. */
const LONG_BLOCK_MS = 100;
/** One look at the stack every 5 ms costs little, and shows every block of 100 ms. */
const PROFILE_EVERY_US = 5000;
/** Memory of the server that makes it write what it knows, each once. */
const WRITE_AT_MB = (process.env.LOAD_PROBE_WRITE_AT_MB ?? '').split(',').filter(Boolean);
/** The list of the heap needs a garbage collection, and that can save a full server. */
const HEAP_ON_THE_WAY = process.env.LOAD_PROBE_HEAP === '1';
const MOST_PLACES = 25;

/** The clock of the CPU profile. */
const microseconds = () => Number(process.hrtime.bigint() / 1000n);

const open = { answers: 0, br: 0, gzip: 0 };
let longest = 0;
let blocks = [];

function takeLine() {
  // Everything that JavaScript ever made, also what is gone again.
  const allocated = v8.getHeapStatistics().total_allocated_bytes;
  const line = { at: Date.now(), longest, blocks, ...process.memoryUsage(), allocated, open };
  const text = `${JSON.stringify(line)}\n`;
  longest = 0;
  blocks = [];
  return text;
}

/** Counts what is open. It changes the functions of zlib only by this count. */
function countOpen() {
  const counted = (name, make) =>
    function (...args) {
      const stream = make.apply(this, args);
      open[name]++;
      stream.once('close', () => open[name]--);
      return stream;
    };
  // Node made these read-only, so an assignment does not work.
  const replace = (name, value) => Object.defineProperty(zlib, name, { value });
  replace('createBrotliCompress', counted('br', zlib.createBrotliCompress));
  replace('createGzip', counted('gzip', zlib.createGzip));
  subscribe('http.server.request.start', ({ response }) => {
    open.answers++;
    response.once('close', () => open.answers--);
  });
}

/** The places in the code whose objects are still in the heap, the largest first. */
export function placesInHeap({ head }, most = MOST_PLACES) {
  const places = [];
  const visit = (node, above) => {
    const { functionName, url, lineNumber } = node.callFrame;
    const name = `${functionName || '(no name)'}${url ? ` ${url}:${lineNumber + 1}` : ''}`;
    const way = [...above, name];
    if (node.selfSize) places.push({ bytes: node.selfSize, way: way.slice(-5) });
    for (const child of node.children) visit(child, way);
  };
  visit(head, []);
  return places.sort((a, b) => b.bytes - a.bytes).slice(0, most);
}

/** The answer of the inspector comes before `post` returns, so this works at the exit too. */
function ask(session, method, params) {
  let answer;
  session.post(method, params, (err, result) => {
    if (err) throw err;
    answer = result;
  });
  return answer;
}

function start() {
  const file = (name) => path.join(FOLDER, name);
  const session = new Session();
  session.connect();
  ask(session, 'Profiler.enable');
  ask(session, 'Profiler.setSamplingInterval', { interval: PROFILE_EVERY_US });
  ask(session, 'Profiler.start');
  ask(session, 'HeapProfiler.startSampling', { samplingInterval: 128 * 1024 });
  countOpen();

  let parts = 0;
  const writeHeap = (part) => {
    const memory = process.memoryUsage();
    // V8 collects the garbage first, so only what the app still holds is in it.
    const { profile } = ask(session, 'HeapProfiler.getSamplingProfile');
    const now = { at: Date.now(), memory, after: process.memoryUsage(), open };
    writeFileSync(
      file(`memory-${part}.json`),
      JSON.stringify({ ...now, places: placesInHeap(profile) }),
    );
  };
  const writeAll = (heapToo) => {
    const part = ++parts;
    if (heapToo) writeHeap(part);
    const { profile } = ask(session, 'Profiler.stop');
    writeFileSync(file(`app-${part}.cpuprofile`), JSON.stringify(profile));
  };

  let last = microseconds();
  let written = Date.now();
  setInterval(() => {
    const now = microseconds();
    const ms = Math.max(0, Math.round((now - last) / 1000 - LOOK_EVERY_MS));
    longest = Math.max(longest, ms);
    if (ms >= LONG_BLOCK_MS) blocks.push({ from: last, to: now, ms });
    if (WRITE_AT_MB.length && process.memoryUsage.rss() > WRITE_AT_MB[0] * 2 ** 20) {
      WRITE_AT_MB.shift();
      writeAll(HEAP_ON_THE_WAY);
      ask(session, 'Profiler.start');
      // The app was blocked by the probe here, not by its own work.
      last = microseconds();
    } else {
      last = now;
    }
    if (Date.now() - written < 1000) return;
    written = Date.now();
    appendFile(file('event-loop.jsonl'), takeLine(), () => {});
  }, LOOK_EVERY_MS).unref();
  process.on('exit', () => {
    appendFileSync(file('event-loop.jsonl'), takeLine());
    writeAll(true);
  });
}

if (FOLDER && isMainThread) start();
