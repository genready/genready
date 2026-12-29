/**
 * What the server of a self-hosted copy sends for its pages: no page of the
 * cloud, no script of ours, and nothing that a search engine may keep. The
 * same checks run for the cloud, where all of it must stay.
 * server/selfHost/app.test.ts asks the running server.
 */
import express from 'express';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const getArticles = vi.hoisted(() => vi.fn(async () => ({ articles: [], total: 0 })));
vi.mock('../storage', () => ({ storage: { getArticles } }));
vi.mock('../db', () => ({ db: {}, pool: {} }));

const OWN = 'http://localhost:3030';
const HIDDEN = [
  '/pricing',
  '/Pricing/',
  '/pricing?plan=pro1',
  '/for-agencies',
  '/site-scans',
  '/ai-visibility',
  '/js-rendering',
  '/ai-bot-visits',
  '/wordpress',
  '/how-the-score-works',
  '/bot',
  '/blog',
  '/blog/my-article',
  '/help',
  '/help/getting-started',
  '/support',
  '/privacy',
  '/terms',
  '/refund',
  '/profile/billing',
  '/profile/branding',
  '/settings/team',
  '/clients',
  '/client',
  '/client/sites/d1',
  '/invite/token',
  '/print/client-report/c1',
];
const SHOWN = [
  '/',
  '/docs/api',
  '/docs/mcp',
  '/auth/login',
  '/auth/register',
  '/dashboard',
  '/domains',
  '/report/r1',
  '/profile',
  '/profile/account',
  '/settings',
  '/admin',
  '/api-keys',
];

let root: string;
beforeAll(() => {
  root = mkdtempSync(path.join(tmpdir(), 'genready-pages-'));
  mkdirSync(path.join(root, 'public'));
  copyFileSync(
    path.resolve(import.meta.dirname, '../../client/index.html'),
    path.join(root, 'public/index.html'),
  );
});
afterAll(() => rmSync(root, { recursive: true, force: true }));

beforeEach(() => {
  vi.resetModules();
  getArticles.mockClear();
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.stubEnv('APP_BASE_URL', OWN);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

async function app() {
  const server = express();
  const { noIndexInSelfHost } = await import('../selfHost/noIndex');
  const { default: sitemap } = await import('../routes/sitemap');
  const { serveStatic } = await import('../static');
  server.use(noIndexInSelfHost);
  server.use(sitemap);
  serveStatic(server, root);
  return server;
}

describe('a self-hosted copy', () => {
  beforeEach(() => vi.stubEnv('SELF_HOSTED', '1'));

  it('answers 404 for every page of the cloud, and 200 for its own', async () => {
    const server = await app();
    const { matchRoute } = await import('../ssr/routes');
    for (const page of HIDDEN) {
      expect((await request(server).get(page)).status, page).toBe(404);
      expect(matchRoute(page), page).toBeNull();
    }
    for (const page of SHOWN) {
      expect((await request(server).get(page)).status, page).toBe(200);
    }
    for (const page of ['/', '/docs/api', '/docs/mcp']) expect(matchRoute(page)).not.toBeNull();
  });

  it('tells search engines to keep no page', async () => {
    const server = await app();
    for (const page of [...SHOWN, '/nope', '/pricing', '/llms.txt']) {
      const answer = await request(server).get(page);
      expect(answer.headers['x-robots-tag'], page).toBe('noindex, nofollow');
      if (page !== '/llms.txt') {
        expect(answer.text).toContain('<meta name="robots" content="noindex, nofollow">');
      }
    }
  });

  it('has no script of ours, and does not allow one', async () => {
    const server = await app();
    for (const page of ['/', '/report/r1', '/nope']) {
      expect((await request(server).get(page)).text).not.toMatch(/hdrobots|data-website-id/);
    }
    const { cspDirectives } = await import('../middleware/csp');
    const directives = JSON.stringify(cspDirectives());
    expect(directives).not.toMatch(/hdrobots|polar/);
    expect(directives).toContain('https://challenges.cloudflare.com');
  });

  // express.static finds the file for each of these and would send it as it was built.
  it.each(['/index.html', '//index.html', '/%69ndex.html', '/assets/..%2findex.html'])(
    'sends its own shell for %s',
    async (address) => {
      const answer = await request(await app()).get(address);
      expect(answer.text).toContain('<meta name="robots" content="noindex, nofollow">');
      expect(answer.text).not.toMatch(/hdrobots|data-website-id/);
    },
  );

  it.each([
    ['1', false],
    ['0', true],
  ])('the spare CSP with SELF_HOSTED=%s names our hosts: %s', async (mode, named) => {
    vi.stubEnv('SELF_HOSTED', mode);
    vi.stubEnv('NODE_ENV', 'production');
    const { securityHeadersMiddleware } = await import('../utils/sanitization');
    const server = express().use(securityHeadersMiddleware, (_req, res) => void res.end());
    const csp = (await request(server).get('/')).headers['content-security-policy'];
    expect(/hdrobots|polar/.test(csp)).toBe(named);
    expect(csp).toContain('frame-src');
  });

  it('the document of the server render has no script of ours and no index', async () => {
    const { buildDocument } = await import('../ssr/document');
    const { staticPageMeta } = await import('@shared/pageMeta');
    const html = buildDocument({
      appHtml: '',
      meta: staticPageMeta('/docs/api')!,
      dehydratedState: {},
      assetTags: '',
    });
    expect(html).toContain('<meta name="robots" content="noindex, nofollow">');
    expect(html).not.toMatch(/hdrobots|index, follow/);
  });

  it('lists only its own pages in the sitemap and in llms.txt', async () => {
    const server = await app();
    const sitemap = await request(server).get('/sitemap.xml');
    expect([...sitemap.text.matchAll(/<loc>(.*?)<\/loc>/g)].map((m) => m[1])).toEqual([
      OWN,
      `${OWN}/docs/api`,
      `${OWN}/docs/mcp`,
    ]);
    expect(getArticles).not.toHaveBeenCalled();
    const llms = (await request(server).get('/llms.txt')).text;
    expect([...llms.matchAll(/\]\((.*?)\)/g)].map((m) => m[1])).toEqual([
      `${OWN}/docs/api`,
      `${OWN}/docs/mcp`,
    ]);
    expect(llms).not.toMatch(/free|paid|plan|agency|pricing/i);
  });
});

describe('the cloud', () => {
  beforeEach(() => vi.stubEnv('SELF_HOSTED', '0'));

  it('keeps every page, and noindex only for the pages of an account', async () => {
    const server = await app();
    for (const page of [...HIDDEN, ...SHOWN]) {
      expect((await request(server).get(page)).status, page).toBe(200);
    }
    for (const page of ['/', '/pricing', '/docs/api', '/bot', '/nope', '/llms.txt']) {
      expect((await request(server).get(page)).headers, page).not.toHaveProperty('x-robots-tag');
    }
    expect((await request(server).get('/dashboard')).headers['x-robots-tag']).toBe(
      'noindex, nofollow',
    );
  });

  it('keeps its shell, its script, its CSP and its lists', async () => {
    const server = await app();
    const shell = readFileSync(path.join(root, 'public/index.html'), 'utf8');
    for (const page of ['/', '/pricing', '/nope']) {
      expect((await request(server).get(page)).text).toBe(shell);
    }
    const { CSP_DIRECTIVES, cspDirectives } = await import('../middleware/csp');
    expect(cspDirectives()).toBe(CSP_DIRECTIVES);
    expect(JSON.stringify(CSP_DIRECTIVES).match(/analytics\.hdrobots\.com/g)).toHaveLength(2);
    expect((await request(server).get('/sitemap.xml')).text).toContain(
      '<loc>https://genready.ai/pricing</loc>',
    );
    expect(getArticles).toHaveBeenCalledTimes(2);
    expect((await request(server).get('/llms.txt')).text).toContain(
      '(https://genready.ai/for-agencies)',
    );
  });
});
