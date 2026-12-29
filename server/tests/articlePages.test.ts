import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { spawn } = vi.hoisted(() => ({ spawn: vi.fn() }));
vi.mock('node:child_process', async (original) => ({
  ...(await original<typeof import('node:child_process')>()),
  spawn,
}));
vi.mock('../db', () => ({ db: {}, pool: {} }));

import { serveStatic } from '../static';
import { cacheClear, cacheGet, cacheSet, TTL } from '../ssr/htmlCache';
import { articleChanged } from '../utils/articlePages';

const post = (slug: string, status = 'published', category = 'blog') => ({
  slug,
  status,
  category,
});
let root: string;
let app: express.Express;
const file = (route: string) => path.join(root, 'prerendered', `${route}.html`);
const write = (route: string, text: string) => {
  fs.mkdirSync(path.dirname(file(route)), { recursive: true });
  fs.writeFileSync(file(route), text);
};
/** The pages that the script was started for, in this order. */
const rendered = () => spawn.mock.calls.map(([, args]) => args[2]);

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'genready-article-pages-'));
  fs.mkdirSync(path.join(root, 'public'));
  fs.writeFileSync(path.join(root, 'public', 'index.html'), 'shell');
  write('/blog', 'old list');
  write('/blog/old', 'old post');
  app = express();
  serveStatic(app, root);
  cacheClear();
  // The script writes its page and ends.
  spawn.mockReset().mockImplementation((_node: string, [, , route]: string[]) => {
    const child = Object.assign(new EventEmitter(), { stderr: null, stdout: null, unref() {} });
    setImmediate(() => {
      write(route, `new ${route}`);
      child.emit('close', 0);
    });
    return child;
  });
  vi.spyOn(console, 'log').mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  fs.rmSync(root, { recursive: true, force: true });
});

describe('a change of an article when SSR serves its page', () => {
  beforeEach(() => vi.stubEnv('SSR_ROUTES', '*'));

  it.each([
    ['publish', null, post('new')],
    ['publish of a draft', post('new', 'draft'), post('new')],
    ['edit', post('old'), post('old')],
    ['new address', post('old'), post('new')],
    ['unpublish', post('old'), post('old', 'draft')],
    ['delete', post('old'), null],
  ])('starts no other program: %s', async (_, before, after) => {
    articleChanged(before, after);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(spawn).not.toHaveBeenCalled();
  });

  it('purges the list, each article that shows the list and the home page, in both versions', () => {
    const keys = ['/', 'md:/', '/blog', '/blog/a', '/blog/b', 'md:/blog', 'md:/blog/a'];
    const others = ['/pricing', '/help', '/help/a', 'md:/help', '/blogger'];
    for (const key of [...keys, ...others]) cacheSet(key, 'x', TTL.content);
    articleChanged(null, post('new'));
    expect(keys.filter((key) => cacheGet(key))).toEqual([]);
    expect(others.filter((key) => cacheGet(key))).toEqual(others);
  });

  it('keeps the home page when a help article changes, because it shows only the blog', () => {
    cacheSet('/', 'x', TTL.content);
    articleChanged(null, post('new', 'published', 'help'));
    expect(cacheGet('/')).toBe('x');
  });

  it('purges both lists when an article moves', () => {
    for (const key of ['/blog', '/help']) cacheSet(key, 'x', TTL.content);
    articleChanged(post('old'), post('old', 'published', 'help'));
    expect([cacheGet('/blog'), cacheGet('/help')]).toEqual([null, null]);
  });
});

describe('the prerendered file of an article that is gone', () => {
  it.each([
    ['delete', null],
    ['unpublish', post('old', 'draft')],
    ['new address', post('new')],
    ['other category', post('old', 'published', 'help')],
  ])('does not answer, also after a restart: %s', async (_, after) => {
    vi.stubEnv('SSR_ROUTES', '*');
    expect((await request(app).get('/blog/old')).text).toBe('old post');
    articleChanged(post('old'), after);
    expect((await request(app).get('/blog/old')).text).toBe('shell');
    expect(fs.existsSync(file('/blog/old'))).toBe(false);
  });

  it('stays when the article is still there', async () => {
    vi.stubEnv('SSR_ROUTES', '*');
    articleChanged(post('old'), post('old'));
    expect((await request(app).get('/blog/old')).text).toBe('old post');
  });
});

describe('a change of an article when SSR does not serve its page', () => {
  beforeEach(() => vi.stubEnv('SSR_ROUTES', ''));

  it('renders the article and the list, and serves them without a restart', async () => {
    articleChanged(null, post('new'));
    await vi.waitFor(async () => {
      expect((await request(app).get('/blog/new')).text).toBe('new /blog/new');
      expect((await request(app).get('/blog')).text).toBe('new /blog');
    });
    expect(rendered()).toEqual(['/blog/new', '/blog', '/']);
  });

  it('renders one page at a time, because the script uses one port', async () => {
    let open = 0;
    let most = 0;
    const start = spawn.getMockImplementation()!;
    spawn.mockImplementation((...args: unknown[]) => {
      most = Math.max(most, ++open);
      return start(...args).on('close', () => open--);
    });
    articleChanged(null, post('a'));
    articleChanged(null, post('b'));
    await vi.waitFor(() => expect(rendered()).toHaveLength(6));
    expect(most).toBe(1);
  });

  it('removes a file that a render wrote after the article was deleted', async () => {
    articleChanged(null, post('new'));
    articleChanged(post('new'), null);
    await vi.waitFor(() => expect(rendered()).toEqual(['/blog/new', '/blog', '/', '/blog', '/']));
    expect(fs.existsSync(file('/blog/new'))).toBe(false);
    expect((await request(app).get('/blog/new')).text).toBe('shell');
  });

  it('goes on when the script does not start or fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const start = spawn.getMockImplementation()!;
    const broken = (event: string, value: unknown) => () => {
      const child = Object.assign(new EventEmitter(), { stderr: null, stdout: null, unref() {} });
      setImmediate(() => child.emit(event, value));
      return child;
    };
    spawn
      .mockImplementationOnce(broken('error', new Error('no node')))
      .mockImplementationOnce(broken('close', 1))
      .mockImplementation(start);
    articleChanged(null, post('new'));
    articleChanged(post('old'), post('old'));
    await vi.waitFor(async () =>
      expect((await request(app).get('/blog/old')).text).toBe('new /blog/old'),
    );
    expect((await request(app).get('/blog/new')).text).toBe('shell');
  });

  it('renders nothing for a draft', async () => {
    articleChanged(post('new', 'draft'), post('new', 'draft'));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(spawn).not.toHaveBeenCalled();
  });

  it('renders nothing in a self-hosted copy: it has no prerendered pages', async () => {
    vi.stubEnv('SELF_HOSTED', '1');
    articleChanged(null, post('new'));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(spawn).not.toHaveBeenCalled();
  });
});

it('no file of the server that can start a program names pm2: the app never restarts itself', () => {
  const server = path.resolve(import.meta.dirname, '..');
  const files = (fs.readdirSync(server, { recursive: true }) as string[]).filter(
    (name) => name.endsWith('.ts') && !name.endsWith('.test.ts'),
  );
  const starters = files.filter((name) =>
    fs.readFileSync(path.join(server, name), 'utf-8').includes('child_process'),
  );
  expect(starters).toContain(path.join('utils', 'prerender.ts'));
  expect(
    starters.filter((name) => /pm2/i.test(fs.readFileSync(path.join(server, name), 'utf-8'))),
  ).toEqual([]);
});
