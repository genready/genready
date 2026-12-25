/**
 * Starts the real server from its bundle, once for each way to run it, and
 * reads what it sends. There is no database: the migrations are left out, and
 * every query fails at once.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { copyFileSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import http from 'node:http';
import { createServer } from 'node:net';
import path from 'node:path';
import type { Plugin } from 'esbuild';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bundleTo, ROOT } from '../tests/helpers/bundle';

interface Answer {
  status: number;
  headers: http.IncomingHttpHeaders;
  cookies: string[];
  body: string;
}

interface App {
  get(path: string, headers?: Record<string, string>): Promise<Answer>;
  post(path: string, body: object, headers?: Record<string, string>): Promise<Answer>;
  output(): string;
}

const withoutMigrations: Plugin = {
  name: 'without-migrations',
  setup(build) {
    build.onLoad({ filter: /server\/selfHost\/migrate\.ts$/ }, () => ({
      contents: 'export const migrateSelfHost = async () => {};',
    }));
  },
};

const children: ChildProcess[] = [];
let folder: string;

async function freePort(): Promise<number> {
  return new Promise((resolve) => {
    const probe = createServer().listen(0, '127.0.0.1', () => {
      const { port } = probe.address() as { port: number };
      probe.close(() => resolve(port));
    });
  });
}

async function startApp(env: Record<string, string>): Promise<App> {
  const port = await freePort();
  const child = spawn(process.execPath, ['dist/index.js'], {
    cwd: folder,
    env: {
      PATH: process.env.PATH,
      NODE_ENV: 'production',
      PORT: String(port),
      DATABASE_URL: 'postgresql://user:password@127.0.0.1:1/none',
      GOOGLE_CLIENT_ID: 'google-id',
      GOOGLE_CLIENT_SECRET: 'google-secret',
      ...env,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
    timeout: 90_000,
    killSignal: 'SIGKILL',
  });
  children.push(child);
  let output = '';
  child.stderr.on('data', (data) => (output += data));
  await new Promise<void>((resolve, reject) => {
    child.stdout.on('data', (data) => {
      output += data;
      if (output.includes('Server fully initialized')) resolve();
    });
    child.once('close', () => reject(new Error(output)));
  });

  const send = (method: string, target: string, headers: Record<string, string>, body = '') =>
    new Promise<Answer>((resolve, reject) => {
      const request = http.request(
        { host: '127.0.0.1', port, method, path: target, headers },
        (res) => {
          let text = '';
          res.setEncoding('utf8');
          res.on('data', (data) => (text += data));
          res.on('end', () =>
            resolve({
              status: res.statusCode ?? 0,
              headers: res.headers,
              cookies: res.headers['set-cookie'] ?? [],
              body: text,
            }),
          );
        },
      );
      request.on('error', reject);
      request.end(body);
    });
  return {
    get: (target, headers = {}) => send('GET', target, headers),
    post: (target, body, headers = {}) =>
      send(
        'POST',
        target,
        { 'content-type': 'application/json', ...headers },
        JSON.stringify(body),
      ),
    output: () => output,
  };
}

/** Requests that together set or clear every cookie that needs no database. */
async function allCookies(app: App): Promise<string[]> {
  const answers = [
    await app.get('/'),
    await app.get('/api/csrf-token'),
    await app.get('/auth/google?marketing=1&returnTo=%2Fx'),
    await app.get('/auth/google/callback?state=x'),
    await app.get('/api/auth/user', { cookie: 'auth-token=x' }),
  ];
  return answers.flatMap((answer) => answer.cookies);
}

/** The path, status and body of each form that has a CAPTCHA. */
async function sendForms(app: App, extra: object): Promise<[string, number, string][]> {
  const token = await app.get('/api/csrf-token');
  const headers = {
    cookie: token.cookies.map((c) => c.split(';')[0]).join('; '),
    'x-csrf-token': (JSON.parse(token.body) as { csrfToken: string }).csrfToken,
  };
  const answers: [string, number, string][] = [];
  for (const [target, body] of [
    ['/api/auth/register', { username: 'kris', email: 'a@example.com', password: 'Sunny-Day-42' }],
    ['/api/auth/login', { username: 'kris', password: 'Sunny-Day-42' }],
    ['/api/auth/request-reset', { email: 'a@example.com' }],
    ['/api/auth/reset-password', { token: 't', password: 'Sunny-Day-42' }],
  ] as const) {
    const answer = await app.post(target, { ...body, ...extra }, headers);
    answers.push([target, answer.status, answer.body]);
  }
  return answers;
}

const COOKIES = ['sessionId', 'x-csrf-token', 'g-oauth-state', 'g-marketing', 'auth-token'];
const CLOUD_ENV = {
  SELF_HOSTED: '0',
  JWT_SECRET: 'j'.repeat(40),
  SESSION_SECRET: 's'.repeat(40),
  CSRF_SECRET: 'c'.repeat(40),
};

beforeAll(async () => {
  folder = await bundleTo('genready-app-', 'server/index.ts', { plugins: [withoutMigrations] });
  mkdirSync(path.join(folder, 'dist/public'));
  copyFileSync(path.join(ROOT, 'client/index.html'), path.join(folder, 'dist/public/index.html'));
}, 60_000);

afterAll(async () => {
  await Promise.all(
    children.map(
      (child) =>
        new Promise((resolve) => {
          if (child.exitCode !== null || child.signalCode !== null) return resolve(null);
          child.once('close', resolve);
          child.kill('SIGKILL');
        }),
    ),
  );
  rmSync(folder, { recursive: true, force: true });
});

describe('a self-hosted copy on http://localhost:3030', () => {
  let app: App;
  beforeAll(async () => {
    // SIGNUP_OPEN: sign-up is closed when the database does not answer.
    app = await startApp({ SELF_HOSTED: '1', SIGNUP_OPEN: '1' });
  }, 60_000);

  it('sends no Secure cookie', async () => {
    const cookies = await allCookies(app);
    for (const name of COOKIES) {
      expect(
        cookies.some((cookie) => cookie.startsWith(`${name}=`)),
        name,
      ).toBe(true);
    }
    expect(cookies.filter((cookie) => /;\s*secure/i.test(cookie))).toEqual([]);
    // Nothing else is weaker.
    for (const cookie of cookies) expect(cookie).toMatch(/HttpOnly; SameSite=(Strict|Lax)/);
  });

  it('sends no header that moves the browser to https', async () => {
    const { headers } = await app.get('/');
    expect(headers).not.toHaveProperty('strict-transport-security');
    expect(headers['content-security-policy']).toContain("default-src 'self'");
    expect(headers['content-security-policy']).not.toContain('upgrade-insecure-requests');
  });

  it.each(['localhost:3030', '127.0.0.1:3030'])('accepts a form from %s', async (host) => {
    const origin = `http://${host}`;
    const token = await app.get('/api/csrf-token', { host });
    const cookie = token.cookies.map((c) => c.split(';')[0]).join('; ');
    const { csrfToken } = JSON.parse(token.body) as { csrfToken: string };
    const answer = await app.post(
      '/auth/logout',
      {},
      { host, origin, cookie, 'x-csrf-token': csrfToken },
    );
    expect(answer.status).toBe(200);
    // The form is on the same origin as the page, so it needs no CORS header.
    expect(answer.headers).not.toHaveProperty('access-control-allow-origin');
    // The password check: it comes to the database, which is not there.
    const signIn = await app.post(
      '/api/auth/login',
      { username: 'kris', password: 'Sunny-Day-42' },
      { host, origin, cookie, 'x-csrf-token': csrfToken },
    );
    expect(signIn.status).toBe(500);
    // Without the token it stays closed.
    expect((await app.post('/auth/logout', {}, { host, origin, cookie })).status).toBe(403);
  });

  it.each([
    'http://localhost:3030',
    'http://127.0.0.1:3030',
    'http://localhost:3031',
    'http://127.0.0.1',
    'https://localhost:3030',
    'http://localhost.evil.example:3030',
    'https://genready.ai',
    'null',
  ])('does not open CORS for %s', async (origin) => {
    const { headers } = await app.get('/', { origin });
    expect(headers).not.toHaveProperty('access-control-allow-origin');
  });

  it('asks for no CAPTCHA without keys', async () => {
    for (const [target, status, body] of await sendForms(app, {})) {
      // It comes to the database, which is not there. A reset stops before: this copy has no email.
      const expected = target.endsWith('request-reset') ? 503 : 500;
      expect([target, status]).toEqual([target, expected]);
      expect(body).not.toMatch(/captcha/i);
      expect(app.output()).not.toMatch(/ZodError/);
    }
  });

  it('has no page of the cloud, no script of ours and nothing to index', async () => {
    for (const page of ['/pricing', '/blog/x', '/help', '/privacy', '/bot', '/clients']) {
      expect((await app.get(page)).status, page).toBe(404);
    }
    for (const page of ['/', '/docs/api', '/docs/mcp', '/auth/login', '/dashboard']) {
      const { status, headers, body } = await app.get(page);
      expect(status, page).toBe(200);
      expect(headers['x-robots-tag']).toBe('noindex, nofollow');
      expect(headers['content-security-policy']).toContain('https://challenges.cloudflare.com');
      expect(`${JSON.stringify(headers)}${body}`).not.toMatch(/hdrobots|polar/);
    }
    expect((await app.get('/api/csrf-token')).headers['x-robots-tag']).toBe('noindex, nofollow');
  });

  it('names its own address in every answer, never genready.ai', async () => {
    const answers = {
      page: await app.get('/docs/api'),
      signIn: await app.get('/auth/login'),
      report: await app.get('/report/abc'),
      missing: await app.get('/nope'),
      file: await app.get('/index.html'),
      robots: await app.get('/robots.txt'),
      llms: await app.get('/llms.txt'),
      protectedResource: await app.get('/.well-known/oauth-protected-resource'),
      authorizationServer: await app.get('/.well-known/oauth-authorization-server'),
      mcp: await app.post('/mcp', {}),
      api: await app.get('/api/v1/usage'),
      openapi: await app.get('/api/docs/swagger-ui-init.js'),
      google: await app.get('/auth/google', { host: 'evil.example' }),
    };
    for (const [name, answer] of Object.entries(answers)) {
      const text = `${JSON.stringify(answer.headers)}\n${answer.body}`;
      const found = text.match(/.*https?:\/\/(www\.)?genready\.ai.*/g) ?? [];
      expect(found, name).toEqual([]);
    }
    expect(answers.page.body).toContain('<link rel="canonical" href="http://localhost:3030" />');
    expect(answers.page.body).toContain(
      '<meta name="genready-self-host" content="{&quot;address&quot;:&quot;http://localhost:3030&quot;,&quot;turnstileSiteKey&quot;:null}"></head>',
    );
    expect(answers.missing.status).toBe(404);
    for (const page of [answers.signIn, answers.report, answers.missing, answers.file]) {
      expect(page.body).toContain('<meta name="genready-self-host"');
    }
    expect(answers.robots.body).toContain('Sitemap: http://localhost:3030/sitemap.xml');
    expect(JSON.parse(answers.protectedResource.body)).toMatchObject({
      resource: 'http://localhost:3030/mcp',
      authorization_servers: ['http://localhost:3030'],
    });
    expect(JSON.parse(answers.authorizationServer.body)).toMatchObject({
      issuer: 'http://localhost:3030',
      token_endpoint: 'http://localhost:3030/oauth/token',
    });
    expect(answers.mcp.headers['www-authenticate']).toContain(
      'resource_metadata="http://localhost:3030/.well-known/oauth-protected-resource"',
    );
    expect(answers.openapi.body).toContain('"url": "http://localhost:3030"');
    // Not from the Host header.
    expect(new URL(answers.google.headers.location ?? '').searchParams.get('redirect_uri')).toBe(
      'http://localhost:3030/auth/google/callback',
    );
  });
});

describe('a proxy in front of the app', () => {
  const HTTPS = { 'x-forwarded-proto': 'https', 'x-forwarded-for': '203.0.113.7' };
  const WARNING = /A request came over https, but APP_BASE_URL is http:/g;

  it('counts for a number in TRUST_PROXY, and https with an http address gives 1 warning', async () => {
    const app = await startApp({ SELF_HOSTED: '1', TRUST_PROXY: '1' });
    await app.get('/robots.txt');
    expect(app.output()).not.toMatch(WARNING);
    // The limit for all requests leaves out loopback, so it shows which address counts.
    expect((await app.get('/robots.txt', HTTPS)).headers).toHaveProperty('ratelimit-limit');
    await app.get('/robots.txt', HTTPS);
    await expect.poll(() => app.output().match(WARNING)).toHaveLength(1);
  }, 60_000);

  it.each([
    ['a self-hosted copy on https', { SELF_HOSTED: '1', APP_BASE_URL: 'https://a.example' }],
    ['the cloud', { ...CLOUD_ENV, APP_BASE_URL: 'http://localhost:3030' }],
  ])(
    'gives no warning in %s',
    async (_name, env) => {
      const app = await startApp(env);
      expect((await app.get('/robots.txt', HTTPS)).status).toBe(200);
      expect(app.output()).not.toMatch(/came over https/);
    },
    60_000,
  );
});

describe.each([
  [
    'a self-hosted copy on https',
    { SELF_HOSTED: '1', APP_BASE_URL: 'https://genready.example.com/' },
  ],
  ['the cloud', CLOUD_ENV],
  // The cloud does not read this variable for its cookies and headers.
  ['the cloud with an http APP_BASE_URL', { ...CLOUD_ENV, APP_BASE_URL: 'http://localhost:3030' }],
])('%s', (_name, env) => {
  let app: App;
  beforeAll(async () => {
    app = await startApp(env);
  }, 60_000);

  it('sends only Secure cookies', async () => {
    const cookies = await allCookies(app);
    for (const name of COOKIES) {
      expect(
        cookies.some((cookie) => cookie.startsWith(`${name}=`)),
        name,
      ).toBe(true);
    }
    // Holds only a path of this site, for 5 minutes. It never was Secure.
    const others = cookies.filter((cookie) => !cookie.startsWith('auth-return-to='));
    for (const cookie of others) {
      expect(cookie).toMatch(/; HttpOnly; Secure; SameSite=(Strict|Lax)$/);
    }
  });

  it('keeps the browser on https', async () => {
    const { headers } = await app.get('/');
    expect(headers['strict-transport-security']).toBe('max-age=31536000; includeSubDomains');
    expect(headers['content-security-policy']).toMatch(/;upgrade-insecure-requests$/);
  });

  it('does not open CORS for localhost', async () => {
    const { headers } = await app.get('/', { origin: 'http://localhost:3030' });
    expect(headers).not.toHaveProperty('access-control-allow-origin');
  });
});

const REQUIRED = '{"message":"CAPTCHA verification required"}';
const FAILED = '{"message":"CAPTCHA verification failed. Please try again."}';

describe.each([
  ['the cloud without a secret', CLOUD_ENV],
  [
    'a self-hosted copy with both keys',
    {
      SELF_HOSTED: '1',
      SIGNUP_OPEN: '1',
      VITE_TURNSTILE_SITE_KEY: 'site',
      TURNSTILE_SECRET_KEY: 'secret',
    },
  ],
])('the CAPTCHA in %s', (_name, env) => {
  it('refuses the 4 forms without a token', async () => {
    const app = await startApp(env);
    const refused = [
      ['/api/auth/register', 400, REQUIRED],
      ['/api/auth/login', 400, REQUIRED],
      ['/api/auth/request-reset', 500, '{"message":"Failed to process password reset request"}'],
      ['/api/auth/reset-password', 500, '{"message":"Failed to reset password"}'],
    ];
    expect(await sendForms(app, {})).toEqual(refused);
    expect(await sendForms(app, { turnstileToken: '' })).toEqual(refused);
    // `test` is a token that server/turnstile.ts refuses without a request to Cloudflare.
    expect(await sendForms(app, { turnstileToken: 'test' })).toEqual(
      refused.map(([target]) => [target, 400, FAILED]),
    );
  }, 60_000);
});

describe('the cloud', () => {
  it('sends client/index.html as it is, and names genready.ai', async () => {
    const app = await startApp({
      ...CLOUD_ENV,
      VITE_TURNSTILE_SITE_KEY: 'site',
      TURNSTILE_SECRET_KEY: 'secret',
    });
    const shell = readFileSync(path.join(ROOT, 'client/index.html'), 'utf8');
    for (const target of ['/auth/login', '/dashboard', '/nope', '/index.html']) {
      expect((await app.get(target)).body).toBe(shell);
    }
    expect((await app.get('/robots.txt')).body).toContain('https://genready.ai/sitemap.xml');
    const { status, headers } = await app.get('/pricing');
    expect(status).toBe(200);
    expect(headers).not.toHaveProperty('x-robots-tag');
    expect(headers['content-security-policy']).toContain('https://analytics.hdrobots.com');
  }, 60_000);
});
