import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from 'vitest';
import http, { type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { hostOf } from './load-pages.mjs';
import {
  Client,
  filesOf,
  PAGES,
  problemOf,
  Readers,
  runControl,
  scanSite,
  SECOND,
  Shelf,
  Visitor,
  visitorAddress,
} from './load-visitors.mjs';

vi.mock('../server/services/securityLogger', () => ({ securityLogger: {} }));
vi.mock('../server/services/ipBlockService', () => ({ ipBlockService: {} }));

type Seen = { method?: string; url: string; headers: IncomingMessage['headers']; body: string };
let seen: Seen[] = [];
let answer: (req: Seen, res: ServerResponse) => void;
let server: Server;
let client: InstanceType<typeof Client>;

beforeAll(async () => {
  server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (part) => (body += part));
    req.on('end', () => {
      const request = { method: req.method, url: req.url ?? '', headers: req.headers, body };
      seen.push(request);
      answer(request, res);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  client = new Client(`http://127.0.0.1:${(server.address() as AddressInfo).port}`);
});
afterAll(() => {
  client.close();
  server.close();
});
beforeEach(() => {
  seen = [];
  answer = (_req, res) => res.setHeader('link', '</x>').end('ok');
});

const never = new AbortController().signal;

describe('Client', () => {
  it('refuses a public address before it sends anything', () => {
    expect(() => new Client('https://genready.ai')).toThrow(/does not send load to genready\.ai/);
  });

  it('measures until the whole answer is here', async () => {
    answer = (_req, res) => {
      res.write('a');
      setTimeout(() => res.end('b'), 80);
    };
    const got = await client.ask('/', { keep: true });
    expect(got).toMatchObject({ status: 200, bytes: 2, text: 'ab' });
    expect(got.ms).toBeGreaterThanOrEqual(75);
  });

  it('gives an error back and does not throw', async () => {
    answer = () => {};
    expect((await client.ask('/', { timeout: 40 })).error).toMatch(/no answer in 0\.04 seconds/);
    answer = (_req, res) => res.destroy();
    expect((await client.ask('/')).error).toBe('ECONNRESET');
    const nobody = new Client('http://127.0.0.1:1');
    expect((await nobody.ask('/')).error).toBe('ECONNREFUSED');
  });

  it('uses a connection again, or a new one each time, as the watchdog does', async () => {
    const ports: (number | undefined)[] = [];
    const count = (req: http.IncomingMessage) => ports.push(req.socket.remotePort);
    server.on('request', count);
    const { base } = client;
    for (const keepAlive of [true, false]) {
      const own = new Client(base, { keepAlive });
      for (let i = 0; i < 3; i++) await own.ask('/');
      own.close();
    }
    server.off('request', count);
    expect(new Set(ports.slice(0, 3)).size).toBe(1);
    expect(new Set(ports.slice(3)).size).toBe(3);
  });
});

describe('problemOf', () => {
  it('accepts only the planned status', () => {
    expect(problemOf({ status: 200 })).toBeUndefined();
    expect(problemOf({ status: 401 }, [200, 401])).toBeUndefined();
    expect(problemOf({ status: 429 })).toBe('status 429');
    expect(problemOf({ error: 'ECONNRESET' })).toBe('ECONNRESET');
  });
});

describe('Visitor', () => {
  it('has its own address and session, as behind the proxy', async () => {
    await new Visitor(client).get('/');
    await new Visitor(client).get('/');
    const [a, b] = seen.map(({ headers }) => headers);
    expect(a['x-forwarded-for']).toMatch(/^10\.\d+\.\d+\.\d+$/);
    expect(a['x-forwarded-for']).not.toBe(b['x-forwarded-for']);
    expect(a['x-session-id']).not.toBe(b['x-session-id']);
    expect(a['accept-encoding']).toMatch(/gzip/);
  });

  it('gets a new address for each number', () => {
    expect([1, 256, 65_536].map(visitorAddress)).toEqual(['10.0.0.1', '10.0.1.0', '10.1.0.0']);
  });

  // The app blocks an address after a request that looks like an attack.
  it('sends nothing that the attack detection of the app blocks', async () => {
    const { AttackDetector } = await import('../server/services/attackDetector');
    await new Visitor(client).post('/api/analyze', {});
    const [{ headers }] = seen;
    const { patterns } = await new AttackDetector().detectAttack({
      path: '/api/analyze',
      body: { url: `http://${hostOf('site1', 'javascript')}/` },
      headers: { ...headers, method: 'POST' },
      userAgent: headers['user-agent'],
      query: {},
    });
    expect(patterns).toEqual([]);
  });
});

describe('the plan of a second', () => {
  it('has 20 views of pages that exist', () => {
    expect(SECOND).toHaveLength(20);
    expect([...new Set(SECOND)].sort()).toEqual(Object.keys(PAGES).sort());
  });
});

describe('Shelf', () => {
  it('has a new article at fixed times, and known ones in between', () => {
    const shelf = new Shelf('blog', 1000, 4);
    const at = (ms: number) => {
      const { path, first } = shelf.next(ms);
      return `${path.split('-').at(-1)}${first ? ' new' : ''}`;
    };
    expect([0, 10, 20, 260, 270, 280, 990, 995, 999].map(at)).toEqual([
      ...['1 new', '1', '1', '2 new', '1', '2', '3 new', '4 new', '1'],
    ]);
  });

  it('keeps the last article for the check before the load', () => {
    const shelf = new Shelf('help', 1);
    const paths = Array.from({ length: 500 }, () => shelf.next(1000).path);
    expect(new Set(paths).size).toBe(39);
    expect(paths).not.toContain('/help/load-check-help-40');
  });
});

describe('filesOf', () => {
  it('finds the scripts and the styles once', () => {
    const html =
      '<link rel="stylesheet" crossorigin href="/assets/a-1.css"><link rel="modulepreload" href="/assets/b.js">' +
      '<script type="module" src="/assets/b.js"></script><img src="/assets/c.png"><a href="/x.js">';
    expect(filesOf(html)).toEqual(['/assets/a-1.css', '/assets/b.js']);
  });
});

describe('Readers', () => {
  const files = Object.fromEntries(Object.keys(PAGES).map((kind) => [kind, ['/assets/a.js']]));
  const read = async (runMs = 300) => {
    const readers = new Readers({ client, reportId: 'r1', files, runMs });
    await readers.run({ perSecond: 100, runMs, stop: never });
    return readers;
  };

  it('opens the planned number of pages, and the requests of each page', async () => {
    const readers = await read(400);
    expect(readers.views).toHaveLength(40);
    expect(readers.answers.health).toHaveLength(2);
    expect(readers.answers.report).toHaveLength(4);
    expect(readers.late).toHaveLength(40);
    expect(readers.answers['  file (js, css)'].length).toBeGreaterThan(10);
    expect(seen.filter(({ url }) => url === '/api/report/r1')).toHaveLength(4);
    expect(readers.views.some(({ error }: { error?: string }) => error)).toBe(false);
  });

  it('asks for /health with its own client', async () => {
    const health = new Client(client.base, { keepAlive: false });
    const readers = new Readers({ client, health, reportId: 'r1', files, runMs: 200 });
    await readers.run({ perSecond: 100, runMs: 200, stop: never });
    const closes = (path: string) =>
      seen.filter(({ url }) => url === path).map(({ headers }) => headers.connection);
    expect(closes('/health')).toEqual(['close']);
    expect(new Set(closes('/'))).toEqual(new Set(['keep-alive']));
  });

  it('does not wait for a slow server', async () => {
    answer = (_req, res) => void setTimeout(() => res.setHeader('link', 'x').end(), 250);
    const readers = await read(200);
    expect(readers.views).toHaveLength(20);
    const times: number[] = readers.views.map(({ ms }: { ms: number }) => ms);
    expect(Math.min(...times)).toBeGreaterThanOrEqual(245);
  });

  it('notices a page that came without its text, although the status is 200', async () => {
    answer = (_req, res) => void res.end('<div id="root"></div>');
    const { answers } = await read(200);
    expect(answers.home[0].error).toMatch(/without its text/);
    expect(answers.report[0].error).toBeUndefined();
  });

  it('counts a report without its data as an error', async () => {
    answer = (req, res) => {
      if (req.url === '/api/report/r1') res.statusCode = 500;
      res.setHeader('link', 'x').end();
    };
    const { answers } = await read(100);
    expect(answers.report[0].error).toBe('status 500');
  });

  it('can leave out parts of the load, to find a cause', async () => {
    const run = async (parts: object) => {
      seen = [];
      const readers = new Readers({ client, reportId: 'r1', files, runMs: 200, ...parts });
      await readers.run({ perSecond: 100, runMs: 200, stop: never });
      const accepted = (file: boolean) => [
        ...new Set(
          seen
            .filter(({ url, method }) => method === 'GET' && url.startsWith('/assets/') === file)
            .map(({ headers }) => headers['accept-encoding']),
        ),
      ];
      return { files: accepted(true), pages: accepted(false) };
    };
    const all = 'gzip, deflate, br';
    expect(await run({})).toEqual({ files: [all], pages: [all] });
    expect(await run({ accept: 'gzip' })).toEqual({ files: ['gzip'], pages: ['gzip'] });
    expect(await run({ acceptFiles: 'identity' })).toEqual({ files: ['identity'], pages: [all] });
    expect(await run({ atOnce: 0 })).toEqual({ files: [], pages: [all] });
    await run({ plan: ['health'] });
    expect(new Set(seen.map(({ url }) => url))).toEqual(new Set(['/health']));
  });

  it('loads all files of a page, but not more than allowed at the same time', async () => {
    let now = 0;
    let most = 0;
    answer = (req, res) => {
      const file = req.url.startsWith('/assets/');
      if (file) most = Math.max(most, ++now);
      setTimeout(() => {
        if (file) now--;
        res.setHeader('link', 'x').end();
      }, 10);
    };
    const many = { home: Array.from({ length: 20 }, (_, i) => `/assets/${i}.js`) };
    const how = { plan: ['home'], atOnce: 6 };
    const readers = new Readers({ client, reportId: 'r1', files: many, runMs: 10, ...how });
    await readers.run({ perSecond: 100, runMs: 10, stop: never });
    expect(readers.answers['  file (js, css)']).toHaveLength(20);
    expect(most).toBe(6);
  });

  it('stops when the app has ended', async () => {
    const readers = new Readers({ client, reportId: 'r1', files, runMs: 60_000 });
    await readers.run({ perSecond: 100, runMs: 60_000, stop: AbortSignal.timeout(50) });
    expect(readers.views.length).toBeLessThan(40);
  });
});

describe('runControl', () => {
  it('asks for the control page only', async () => {
    const answers = await runControl({ client, runMs: 20, stop: never });
    expect(answers[0].error).toBeUndefined();
    expect(new Set(seen.map(({ url }) => url))).toEqual(new Set(['/control']));
  });
});

describe('scanSite', () => {
  const host = hostOf('site1', 'small');
  const app = (states: string[], start = 200) => {
    answer = (req, res) => {
      if (req.url === '/api/csrf-token') {
        res.setHeader('set-cookie', ['sessionId=s1; Path=/; Secure', 'x-csrf-token=c1; Path=/']);
        return void res.end('{"csrfToken":"t1"}');
      }
      if (req.url === '/api/analyze') {
        res.statusCode = start;
        return void res.end(start === 200 ? '{"jobId":"j1"}' : '{"message":"no"}');
      }
      return void res.end(
        JSON.stringify({ status: states.length > 1 ? states.shift() : states[0] }),
      );
    };
  };

  it('starts a scan as the page does, and asks until it has ended', async () => {
    app(['queued', 'processing', 'complete']);
    const result = await scanSite({ client, host, stop: never, poll: 5 });
    expect(result).toEqual({ host, id: 'j1', status: 'complete' });
    const start = seen.find(({ url }) => url === '/api/analyze');
    expect(start?.headers).toMatchObject({
      cookie: 'sessionId=s1; x-csrf-token=c1',
      'x-csrf-token': 't1',
      'content-type': 'application/json',
    });
    expect(JSON.parse(start?.body ?? '')).toEqual({ url: 'http://site1-small.load-check.test/' });
    expect(seen.at(-1)?.url).toBe('/api/report/j1');
    expect(new Set(seen.map(({ headers }) => headers['x-forwarded-for'])).size).toBe(1);
  });

  it('says why a scan did not start', async () => {
    app([], 429);
    const result = await scanSite({ client, host, stop: never, poll: 5 });
    expect(result.status).toBe('refused');
    expect(result.error).toMatch(/status 429 \{"message":"no"\}/);
  });

  it('ends without a result when the run is over', async () => {
    app(['queued']);
    const stop = AbortSignal.timeout(60);
    expect((await scanSite({ client, host, stop, poll: 10 })).status).toBe('not finished');
  });
});
