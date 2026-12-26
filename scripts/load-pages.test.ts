import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import http from 'node:http';
import { createPageServer, hostOf, kindOf, makePages, MIX, siteHosts } from './load-pages.mjs';
import { PAGES_SUBNET } from './load-copy.mjs';
import { isPrivateIP } from '../server/utils/ipSafety';
import { detectPageErrors } from '../server/workers/analysis/errorDetection';
import { detectFramework, looksLikeJsShell } from '../server/workers/analysis/jsVisibilityGap';
import { PAGE_TEXT_MAX_BYTES } from '../server/services/siteAnalysis/fetchPageText';

const pages: Record<string, string> = makePages();
const textOf = (html: string) => html.replace(/<(script|style)[^]*?<\/\1>|<[^>]*>/g, ' ').trim();
const wordsOf = (html: string) => textOf(html).split(/\s+/).length;

describe('siteHosts', () => {
  it('has the planned number of each kind, and every host once', () => {
    const hosts: string[] = siteHosts(100);
    const counts = Object.groupBy(hosts, (host) => kindOf(host) ?? 'none');
    expect(Object.fromEntries(Object.entries(counts).map(([k, v]) => [k, v?.length]))).toEqual(MIX);
    expect(new Set(hosts).size).toBe(100);
  });

  it('mixes the kinds, so that not all large pages come at once', () => {
    const large = siteHosts(100).flatMap((host: string, i: number) =>
      kindOf(host) === 'large' ? [i] : [],
    );
    expect(large.at(-1) - large[0]).toBeGreaterThan(50);
  });

  it('can use only the named kinds, in the same mix', () => {
    const hosts: string[] = siteHosts(120, ['small', 'large']);
    expect(new Set(hosts).size).toBe(120);
    const large = hosts.filter((host) => kindOf(host) === 'large');
    expect(hosts.every((host) => ['small', 'large'].includes(kindOf(host) ?? ''))).toBe(true);
    expect(large.length).toBeGreaterThan(15);
    expect(large.length).toBeLessThan(35);
    expect(() => siteHosts(1, ['huge'])).toThrow(/no page kind huge/);
  });

  it('has a page for each kind', () => {
    expect(Object.keys(pages).sort()).toEqual(Object.keys(MIX).sort());
  });
});

describe('the scanned pages', () => {
  it('have the sizes that their names promise, and the app reads all of them', () => {
    expect(pages.small.length).toBeLessThan(5_000);
    expect(pages.normal.length).toBeGreaterThan(30_000);
    expect(pages.large.length).toBeGreaterThan(2_000_000);
    expect(pages.elements.match(/<[a-z]/g)?.length).toBeGreaterThan(70_000);
    for (const html of Object.values(pages)) {
      expect(Buffer.byteLength(html)).toBeLessThan(PAGE_TEXT_MAX_BYTES);
    }
  });

  it('are the same in every run', () => {
    expect(makePages()).toEqual(pages);
  });

  it('lead to no other site', () => {
    for (const html of Object.values(pages)) {
      const outside = [...html.matchAll(/https?:\/\/([\w.-]+)/g)].map(([, host]) => host);
      // The name of a vocabulary, not a link.
      expect(outside.filter((host) => host !== 'schema.org')).toEqual([]);
    }
  });

  it('need the browser only when they are built with JavaScript', () => {
    const needsBrowser = (html: string) =>
      detectFramework(html).hasSPAMarkers || looksLikeJsShell(html, wordsOf(html));
    for (const [kind, html] of Object.entries(pages)) {
      expect([kind, needsBrowser(html)]).toEqual([kind, kind === 'javascript']);
    }
  });

  it('are no error pages for the app', () => {
    for (const kind of ['small', 'normal', 'large', 'elements']) {
      const text = textOf(pages[kind]);
      const result = detectPageErrors(200, pages[kind], wordsOf(pages[kind]), text.length);
      expect([kind, result.shouldFail]).toEqual([kind, false]);
    }
  });
});

describe('PAGES_SUBNET', () => {
  // The app must refuse private addresses. When it refuses this range too one
  // day, the load check needs another range, not a switch in the app.
  it('counts as public for the app', () => {
    const start = PAGES_SUBNET.replace(/0\/24$/, '');
    for (const last of [2, 100, 254]) expect(isPrivateIP(`${start}${last}`)).toBe(false);
  });
});

describe('the page server', () => {
  let server: Server;
  beforeAll(async () => {
    server = createPageServer({ slowMs: 60 });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  });
  afterAll(() => {
    server.close();
  });

  const get = (host: string, path = '/') =>
    new Promise<{ status?: number; type?: string; text: string; ms: number }>((resolve, reject) => {
      const from = performance.now();
      const { port } = server.address() as AddressInfo;
      http
        .get({ host: '127.0.0.1', port, path, headers: { host }, agent: false }, (answer) => {
          let text = '';
          answer.on('data', (part) => (text += part));
          answer.on('end', () => {
            const { statusCode: status, headers } = answer;
            resolve({ status, type: headers['content-type'], text, ms: performance.now() - from });
          });
        })
        .on('error', reject);
    });

  it('gives each host the page of its kind', async () => {
    for (const kind of Object.keys(MIX)) {
      const answer = await get(hostOf('site9', kind));
      expect([kind, answer.status, answer.text === pages[kind]]).toEqual([kind, 200, true]);
      expect(answer.type).toMatch(/^text\/html/);
    }
  });

  it('waits before the answer of a slow page', async () => {
    expect((await get(hostOf('site9', 'slow'))).ms).toBeGreaterThanOrEqual(55);
  });

  it('has the files of the pages, and 404 for the rest', async () => {
    const host = hostOf('site9', 'javascript');
    expect(JSON.parse((await get(host, '/data.json')).text).parts.length).toBeGreaterThan(20);
    expect((await get(host, '/app.js')).type).toBe('text/javascript');
    expect((await get(host, '/robots.txt')).text).toMatch(/Allow: \//);
    expect((await get(host, '/llms.txt')).status).toBe(404);
    expect((await get('127.0.0.1:80', '/control')).status).toBe(200);
    expect((await get('unknown.example')).status).toBe(404);
  });
});
