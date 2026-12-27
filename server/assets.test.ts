import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import express, { type Express } from 'express';
import request from 'supertest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { brotliCompressSync, gzipSync } from 'zlib';
import { useAssets } from './assets';

const SCRIPT = 'console.log("the script");\n'.repeat(200);
const STYLE = '.a { color: red; }\n'.repeat(200);
const ICON = '<svg xmlns="http://www.w3.org/2000/svg"><path d="M0 0"/></svg>\n'.repeat(100);
const YEAR = 'public, max-age=31536000, immutable';

let root: string;
let app: Express;

/** What reached the code after the files: sessions, CSRF and the routers. */
let passed: string[] = [];

beforeAll(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'genready-assets-'));
  const folder = path.join(root, 'public', 'assets');
  fs.mkdirSync(folder, { recursive: true });
  const write = (name: string, body: string | Buffer) =>
    fs.writeFileSync(path.join(folder, name), body);
  const withCopies = (name: string, body: string) => {
    write(name, body);
    write(`${name}.br`, brotliCompressSync(body));
    write(`${name}.gz`, gzipSync(body));
  };
  withCopies('index-abc.js', SCRIPT);
  withCopies('index-abc.css', STYLE);
  // A file of an earlier build, which stays in the folder for 7 days.
  withCopies('index-old.js', `${SCRIPT}// old`);
  write('gzip-only.js', SCRIPT);
  write('gzip-only.js.gz', gzipSync(SCRIPT));
  write('icon.svg', ICON);
  write('picture.png', Buffer.from([137, 80, 78, 71, 1, 2, 3]));
  write('index-abc.js.map', '{"sources":[]}');
  fs.writeFileSync(path.join(root, 'public', 'secret.txt'), 'outside the folder');
  fs.writeFileSync(path.join(root, 'public', 'secret.txt.br'), brotliCompressSync('outside'));

  app = express();
  useAssets(app, root);
  app.use((req, res) => {
    passed.push(req.originalUrl);
    res.status(404).send('from the app'.repeat(200));
  });
});

afterAll(() => fs.rmSync(root, { recursive: true, force: true }));

const get = (url: string, accept: string, headers: Record<string, string> = {}) =>
  request(app)
    .get(url)
    .set({ 'Accept-Encoding': accept, ...headers })
    .buffer(true)
    .parse((res, done) => {
      // As bytes: supertest unpacks them, and would read some types as text.
      const parts: Buffer[] = [];
      res.on('data', (part: Buffer) => parts.push(part));
      res.on('end', () => done(null, Buffer.concat(parts)));
    });

describe('a file with compressed copies', () => {
  it('goes out as the .br file, with its length, type, cache time and Vary', async () => {
    const res = await get('/assets/index-abc.js', 'gzip, deflate, br, zstd');
    expect(res.status).toBe(200);
    expect(res.headers).toMatchObject({
      'content-encoding': 'br',
      'content-type': 'application/javascript; charset=utf-8',
      'cache-control': YEAR,
      'content-length': String(brotliCompressSync(SCRIPT).length),
      vary: 'Accept-Encoding',
    });
    expect(res.body.toString()).toBe(SCRIPT);
  });

  it('goes out as the .gz file to a client without brotli', async () => {
    const res = await get('/assets/index-abc.css', 'gzip');
    expect(res.headers).toMatchObject({
      'content-encoding': 'gzip',
      'content-type': 'text/css; charset=utf-8',
      'content-length': String(gzipSync(STYLE).length),
      vary: 'Accept-Encoding',
    });
    expect(res.body.toString()).toBe(STYLE);
  });

  it.each([
    ['br;q=0.5, gzip;q=0.9', 'gzip'],
    ['br;q=1.0, gzip;q=0.8', 'br'],
    ['br;q=0, gzip', 'gzip'],
    ['BR', 'br'],
    ['*', 'br'],
    ['*;q=0.5, gzip;q=0.8', 'gzip'],
    ['br;q=0, *', 'gzip'],
    ['br;q=0, gzip;q=0', undefined],
    ['identity, br;q=0.5', undefined],
    ['identity;q=0.2, gzip;q=0.5', 'gzip'],
    // The build writes no copy for this one.
    ['deflate', undefined],
    ['identity', undefined],
    ['', undefined],
  ])('reads "Accept-Encoding: %s" and sends: %s', async (accept, encoding) => {
    const res = await get('/assets/index-abc.js', accept);
    expect(res.status).toBe(200);
    expect(res.headers['content-encoding']).toBe(encoding);
    expect(res.headers.vary).toBe('Accept-Encoding');
    if (!encoding) expect(res.body.toString()).toBe(SCRIPT);
  });

  it('answers HEAD with the headers of GET and no body', async () => {
    const res = await request(app).head('/assets/index-abc.js').set('Accept-Encoding', 'br');
    expect(res.status).toBe(200);
    expect(res.headers['content-encoding']).toBe('br');
    expect(res.headers['content-length']).toBe(String(brotliCompressSync(SCRIPT).length));
    expect(res.text).toBeUndefined();
  });

  it('answers 304 to its own ETag, and has another ETag for each copy', async () => {
    const tags = await Promise.all(
      ['br', 'gzip', 'identity'].map(
        async (accept) => (await get('/assets/index-abc.js', accept)).headers.etag,
      ),
    );
    expect(new Set(tags).size).toBe(3);
    const again = await get('/assets/index-abc.js', 'br', { 'If-None-Match': tags[0] });
    expect(again.status).toBe(304);
    expect(again.headers.vary).toBe('Accept-Encoding');
    expect(again.body.length).toBe(0);
    const other = await get('/assets/index-abc.js', 'br', { 'If-None-Match': tags[1] });
    expect(other.status).toBe(200);
  });

  // A part of a compressed file is of no use to a client that asks for a part of the script.
  it('answers a Range request with a part of the plain file', async () => {
    const res = await get('/assets/index-abc.js', 'br, gzip', { Range: 'bytes=0-6' });
    expect(res.status).toBe(206);
    expect(res.headers['content-encoding']).toBeUndefined();
    expect(res.headers['content-range']).toBe(`bytes 0-6/${SCRIPT.length}`);
    expect(res.body.toString()).toBe('console');
  });

  it('works for a file of an earlier build, and with a query', async () => {
    const res = await get('/assets/index-old.js?v=1', 'br');
    expect(res.status).toBe(200);
    expect(res.body.toString()).toBe(`${SCRIPT}// old`);
  });
});

describe('a file without a compressed copy', () => {
  it('uses the .gz file when only the .br file is missing', async () => {
    const res = await get('/assets/gzip-only.js', 'br, gzip');
    expect(res.headers['content-encoding']).toBe('gzip');
    expect(res.headers['content-type']).toBe('application/javascript; charset=utf-8');
  });

  // These requests do not count in the rate limit, so each one must be cheap.
  it('goes out as it is when no copy exists: nothing is compressed for a request', async () => {
    const res = await get('/assets/icon.svg', 'gzip, deflate');
    expect(res.status).toBe(200);
    expect(res.headers).toMatchObject({ 'cache-control': YEAR, vary: 'Accept-Encoding' });
    expect(res.headers['content-encoding']).toBeUndefined();
    expect(res.headers['content-type']).toContain('image/svg+xml');
    expect(res.body.toString()).toBe(ICON);
  });

  it('sends a picture as it is', async () => {
    const res = await get('/assets/picture.png', 'br, gzip');
    expect(res.status).toBe(200);
    expect(res.headers['content-encoding']).toBeUndefined();
    expect(res.headers['content-type']).toBe('image/png');
    expect(res.body.length).toBe(7);
  });
});

describe('the way of a request', () => {
  it('ends at the file: no session, no router', async () => {
    passed = [];
    await get('/assets/index-abc.js', 'br');
    await get('/assets/index-abc.js', 'identity');
    await get('/assets/picture.png', 'br');
    expect(passed).toEqual([]);
  });

  it('goes on with the same address when the file does not exist', async () => {
    passed = [];
    const res = await get('/assets/gone.js?v=1', 'br, gzip');
    expect(res.status).toBe(404);
    expect(passed).toEqual(['/assets/gone.js?v=1']);
    // The answer of the app is compressed by the app, not marked as a file.
    expect(res.headers['cache-control']).toBeUndefined();
    expect(res.body.toString()).toContain('from the app');
  });

  it.each(['/assets/index-abc.js.map', '/assets/index-abc.js.%6dap'])(
    'never sends a source map: %s',
    async (url) => {
      const res = await get(url, 'br');
      expect(res.status).toBe(404);
      expect(res.body.toString()).not.toContain('sources');
    },
  );

  it.each([
    '/assets/..%2fsecret.txt',
    '/assets/%2e%2e/secret.txt',
    '/assets/..%5csecret.txt',
    '/assets/%00index-abc.js',
    '/assets/%',
    '/assets/',
  ])('sends nothing from outside the folder: %s', async (url) => {
    const res = await get(url, 'br, gzip');
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(res.headers['cache-control']).toBeUndefined();
  });

  it('leaves other methods to the app', async () => {
    passed = [];
    await request(app).post('/assets/index-abc.js');
    expect(passed).toEqual(['/assets/index-abc.js']);
  });

  it('still compresses the answers of the app', async () => {
    expect((await get('/api/x', 'gzip')).headers['content-encoding']).toBe('gzip');
  });
});

describe('server/index.ts', () => {
  it('sends the files before the sessions and the routers', () => {
    const index = fs.readFileSync(path.resolve(import.meta.dirname, 'index.ts'), 'utf8');
    const files = index.indexOf('useAssets(app,');
    expect(files).toBeGreaterThan(index.indexOf('helmet({'));
    for (const later of [
      'app.use(cookieParser())',
      'app.use(csrfMiddleware)',
      'registerRoutes(app',
    ])
      expect(files).toBeLessThan(index.indexOf(later));
  });
});
