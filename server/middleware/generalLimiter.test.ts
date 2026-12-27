import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import express, { type Express } from 'express';
import request from 'supertest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { useAssets } from '../assets';
import { createGeneralLimiter } from './generalLimiter';

const MAX = 3;
let root: string;
let app: Express;

beforeAll(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'genready-limiter-'));
  fs.mkdirSync(path.join(root, 'public', 'assets'), { recursive: true });
  fs.writeFileSync(path.join(root, 'public', 'assets', 'index-abc.js'), 'let a;');
});
afterAll(() => fs.rmSync(root, { recursive: true, force: true }));

// The same order as in server/index.ts.
beforeEach(() => {
  app = express();
  app.set('trust proxy', 1);
  const limiter = createGeneralLimiter(MAX);
  app.use(limiter);
  app.use((_req, res, next) => {
    res.set('X-After-Limiter', 'yes');
    next();
  });
  useAssets(app, root);
  app.use('/assets', limiter);
  app.use((_req, res) => res.status(200).send('from the app'));
});

type Method = 'get' | 'head' | 'post';
const ask = (url: string, method: Method = 'get', ip = '203.0.113.7') =>
  request(app)[method](url).set('X-Forwarded-For', ip);
/** The status of MAX + 1 requests in a row: the last one is over the limit. */
async function statuses(url: string, method?: Method, ip?: string) {
  const all: number[] = [];
  for (let i = 0; i <= MAX; i++) all.push((await ask(url, method, ip)).status);
  return all;
}

describe('the general rate limit', () => {
  it.each(['get', 'head'] as const)('does not count the files of the build: %s', async (method) => {
    expect(await statuses('/assets/index-abc.js', method)).toEqual([200, 200, 200, 200]);
    const page = await ask('/');
    expect(page.status).toBe(200);
    expect(page.headers['ratelimit-remaining']).toBe(String(MAX - 1));
  });

  it('still sends a file to a visitor who is over the limit, after the headers', async () => {
    expect(await statuses('/')).toEqual([200, 200, 200, 429]);
    const file = await ask('/assets/index-abc.js');
    expect(file.status).toBe(200);
    expect(file.headers['x-after-limiter']).toBe('yes');
  });

  it.each([
    ['/', 'get'],
    ['/api/x', 'post'],
    ['/assets', 'get'],
    ['/assetsx/index-abc.js', 'get'],
    ['/Assets/gone.js', 'get'],
    ['/assets/index-abc.js', 'post'],
    // Not a file: the request goes on to the app.
    ['/assets/gone.js', 'get'],
    ['/assets/health', 'get'],
    ['/assets/assets/gone.js', 'get'],
  ] as const)('counts %s once (%s)', async (url, method) => {
    expect(await statuses(url, method)).toEqual([200, 200, 200, 429]);
  });

  it.each(['/health', '/api/health', '/api/auth/user', '/api/logo'])(
    'does not count %s',
    async (url) => expect(await statuses(url)).toEqual([200, 200, 200, 200]),
  );

  it('does not count this computer', async () => {
    expect(await statuses('/', 'get', '127.0.0.1')).toEqual([200, 200, 200, 200]);
  });
});

describe('server/index.ts', () => {
  it('keeps the headers for the files, and counts the requests that go on', () => {
    const index = fs.readFileSync(path.resolve(import.meta.dirname, '..', 'index.ts'), 'utf8');
    const places = [
      'helmet({',
      'app.use(limiter)',
      "'Access-Control-Allow-Origin'",
      'useAssets(app,',
      "app.use('/assets', limiter)",
      'app.use(jsonBodyParser)',
    ].map((text) => index.indexOf(text));
    expect(places).not.toContain(-1);
    expect(places).toEqual([...places].sort((a, b) => a - b));
  });
});
