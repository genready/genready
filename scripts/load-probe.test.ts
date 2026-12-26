import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { execFile } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

/** A small server: it blocks once, and keeps some answers and objects. */
const APP = `
import http from 'node:http';
import { createRequire } from 'node:module';
const zlib = createRequire(import.meta.url)('zlib');
const kept = [];
function keepObjects() { for (let i = 0; i < 200000; i++) kept.push({ i, text: 'a' + i }); }
let garbage = [];
function makeGarbage() { for (let i = 0; i < 300000; i++) garbage.push({ i, text: 'b' + i }); garbage = []; }
const server = http.createServer((req, res) => {
  const stream = zlib.createBrotliCompress();
  stream.pipe(res);
  stream.write('x'.repeat(5000));
  if (req.url === '/end') stream.end();
});
server.listen(0, '127.0.0.1', async () => {
  const { port } = server.address();
  keepObjects();
  makeGarbage();
  const end = performance.now() + 200;
  while (performance.now() < end);
  http.get({ port, path: '/open' }).on('error', () => {});
  await new Promise((done) => http.get({ port, path: '/end' }, (res) => res.resume().on('end', done)));
  setTimeout(() => process.exit(kept.length ? 0 : 1), 1300);
});
`;

describe('the probe', () => {
  let folder = '';
  const start = async (env = {}) => {
    folder = mkdtempSync(path.join(tmpdir(), 'load-probe-'));
    writeFileSync(path.join(folder, 'app.mjs'), APP);
    const probe = path.join(import.meta.dirname, 'load-probe.mjs');
    await promisify(execFile)(process.execPath, [`--import=${probe}`, 'app.mjs'], {
      cwd: folder,
      // Every server has more than 10 MB, so the first part is written at once.
      env: { ...process.env, LOAD_PROBE_FOLDER: folder, LOAD_PROBE_WRITE_AT_MB: '10,9000', ...env },
    });
  };
  beforeAll(() => start({ LOAD_PROBE_HEAP: '1' }));
  afterAll(() => rmSync(folder, { recursive: true }));

  const read = (name: string) => readFileSync(path.join(folder, name), 'utf8');

  it('writes the parts of the memory and what is open', () => {
    const lines = read('event-loop.jsonl')
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line));
    const last = lines.at(-1);
    expect(last.allocated).toBeGreaterThan(last.heapUsed);
    for (const part of ['rss', 'heapUsed', 'heapTotal', 'external', 'arrayBuffers']) {
      expect(last[part]).toBeGreaterThan(0);
    }
    expect(last.open).toEqual({ answers: 1, br: 1, gzip: 0 });
    expect(Math.max(...lines.map(({ longest }) => longest))).toBeGreaterThan(150);
  });

  it('writes the profile and the heap on the way, and again at the end', () => {
    const files = readdirSync(folder).filter((name) => /^(app-|memory-)/.test(name));
    expect(files.sort()).toEqual([
      ...['app-1.cpuprofile', 'app-2.cpuprofile', 'memory-1.json', 'memory-2.json'],
    ]);
    const [first, second] = [1, 2].map((n) => JSON.parse(read(`app-${n}.cpuprofile`)));
    expect(second.startTime).toBeGreaterThanOrEqual(first.endTime);
    const { places, memory, after } = JSON.parse(read('memory-2.json'));
    expect(after.heapUsed).toBeLessThan(memory.heapUsed);
    expect(JSON.stringify(places)).not.toMatch(/makeGarbage/);
    expect(places[0].way.join()).toMatch(/keepObjects/);
    expect(places[0].bytes).toBeGreaterThan(5_000_000);
  });

  it('leaves the heap alone on the way, unless it is asked for', async () => {
    rmSync(folder, { recursive: true });
    await start();
    const files = readdirSync(folder).filter((name) => /^(app-|memory-)/.test(name));
    expect(files.sort()).toEqual(['app-1.cpuprofile', 'app-2.cpuprofile', 'memory-2.json']);
  });
});
