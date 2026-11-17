/**
 * A scan reads robots.txt, the sitemap, llms.txt, the links in llms.txt,
 * site pages and images through fetchWithTimeout, and those calls set no
 * User-Agent. undici then sent its own name, so a site owner saw requests that
 * did not say GenReadyBot, and a robots.txt served per user agent was read for
 * the wrong name. The guarded fetcher now names GenReadyBot unless the caller
 * names something else.
 */
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest';
import { BROWSER_USER_AGENT, GENREADY_BOT_USER_AGENT } from '../utils/crawlerIdentity';

vi.mock('../utils/ipSafety', async (orig) => {
  const real = await orig<typeof import('../utils/ipSafety')>();
  return {
    ...real,
    resolveSafeIps: async (host: string) =>
      host === 'site.test'
        ? { safe: true, ips: [{ address: '127.0.0.1', family: 4 }] }
        : real.resolveSafeIps(host),
  };
});

let server: http.Server;
let port = 0;
const seen: Array<string | undefined> = [];

beforeAll(async () => {
  server = http.createServer((req, res) => {
    seen.push(req.headers['user-agent']);
    if (req.url === '/moved') {
      res.writeHead(301, { location: '/robots.txt' });
      res.end();
      return;
    }
    res.writeHead(200, { 'content-type': 'text/plain' });
    res.end('User-agent: *\nAllow: /\n');
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  port = (server.address() as AddressInfo).port;
});

afterAll(() => {
  server.closeAllConnections?.();
  server.close();
});

async function lastUserAgent(run: () => Promise<Response>): Promise<string | undefined> {
  const response = await run();
  await response.arrayBuffer();
  return seen.at(-1);
}

describe('the name the guarded fetcher sends', () => {
  it('is GenReadyBot when the caller sets no User-Agent', async () => {
    const { fetchWithTimeout } = await import('../utils/fetchWithTimeout');
    const ua = await lastUserAgent(() =>
      fetchWithTimeout(`http://site.test:${port}/robots.txt`, {}, 5000),
    );
    expect(ua).toBe(GENREADY_BOT_USER_AGENT);
  });

  it('stays GenReadyBot on every redirect hop', async () => {
    const { fetchWithTimeout } = await import('../utils/fetchWithTimeout');
    seen.length = 0;
    await lastUserAgent(() => fetchWithTimeout(`http://site.test:${port}/moved`, {}, 5000));
    expect(seen).toEqual([GENREADY_BOT_USER_AGENT, GENREADY_BOT_USER_AGENT]);
  });

  it('keeps other headers the caller sets', async () => {
    const { fetchWithTimeout } = await import('../utils/fetchWithTimeout');
    const ua = await lastUserAgent(() =>
      fetchWithTimeout(
        `http://site.test:${port}/robots.txt`,
        { headers: { Accept: 'text/plain' } },
        5000,
      ),
    );
    expect(ua).toBe(GENREADY_BOT_USER_AGENT);
  });

  it.each([
    ['a plain object', { 'User-Agent': BROWSER_USER_AGENT }],
    ['a lower-case key', { 'user-agent': BROWSER_USER_AGENT }],
    ['a Headers object', new Headers({ 'User-Agent': BROWSER_USER_AGENT })],
  ])('is the name the caller sets in %s', async (_label, headers) => {
    const { fetchWithTimeout } = await import('../utils/fetchWithTimeout');
    const ua = await lastUserAgent(() =>
      fetchWithTimeout(`http://site.test:${port}/robots.txt`, { headers }, 5000),
    );
    expect(ua).toBe(BROWSER_USER_AGENT);
  });

  it('is GenReadyBot on a single hop too', async () => {
    const { fetchSingleHop } = await import('../utils/fetchWithTimeout');
    const ua = await lastUserAgent(() =>
      fetchSingleHop(`http://site.test:${port}/robots.txt`, {}, 5000),
    );
    expect(ua).toBe(GENREADY_BOT_USER_AGENT);
  });
});
