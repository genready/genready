/**
 * Runs inside the app of a load check, before the app itself (`node --import`).
 * It measures how long the event loop was blocked. While it is blocked, nobody
 * gets an answer. The app does not know about it.
 */
import { appendFile, appendFileSync } from 'node:fs';
import { isMainThread } from 'node:worker_threads';

const FILE = process.env.LOAD_PROBE_FILE;
const LOOK_EVERY_MS = 20;
/** Shorter blocks are counted only as the longest of their second. */
const LONG_BLOCK_MS = 100;

/** The clock of the CPU profile. */
const microseconds = () => Number(process.hrtime.bigint() / 1000n);

function takeLine() {
  const line = { at: Date.now(), longest, blocks, rss: process.memoryUsage.rss() };
  longest = 0;
  blocks = [];
  return `${JSON.stringify(line)}\n`;
}

let longest = 0;
let blocks = [];

if (FILE && isMainThread) {
  let last = microseconds();
  let written = Date.now();
  setInterval(() => {
    const now = microseconds();
    const ms = Math.max(0, Math.round((now - last) / 1000 - LOOK_EVERY_MS));
    longest = Math.max(longest, ms);
    if (ms >= LONG_BLOCK_MS) blocks.push({ from: last, to: now, ms });
    last = now;
    if (Date.now() - written < 1000) return;
    written = Date.now();
    appendFile(FILE, takeLine(), () => {});
  }, LOOK_EVERY_MS).unref();
  process.on('exit', () => appendFileSync(FILE, takeLine()));
}
