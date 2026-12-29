import { describe, it, expect, afterEach, vi } from 'vitest';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { parse } from 'yaml';
import { DEFAULT_SELF_HOST_ADDRESS } from '@shared/selfHost';

// The files that start a self-hosted copy. No test here starts Docker: they
// hold the points that keep a copy private and its data safe.
const ROOT = path.resolve(import.meta.dirname, '../..');
const read = (file: string) => readFileSync(path.join(ROOT, file), 'utf8');

interface Service {
  image?: string;
  build?: string | { context: string; dockerfile: string };
  pull_policy?: string;
  init?: boolean;
  ports?: string[];
  env_file?: { path: string; required: boolean }[];
  environment?: Record<string, string>;
  volumes?: string[];
  healthcheck?: { test: string[]; start_period: string };
  depends_on?: Record<string, { condition: string }>;
  restart?: string;
  logging?: { driver: string; options: Record<string, string> };
  stop_grace_period?: string;
}
interface ComposeFile {
  name: string;
  services: Record<'app' | 'db' | 'extractor', Service>;
  volumes: Record<string, unknown>;
}

const compose = parse(read('docker-compose.yml')) as ComposeFile;
const { app, db, extractor } = compose.services;
const dockerfile = read('Dockerfile');
/** The last stage: what the image really has. */
const image = dockerfile.slice(dockerfile.lastIndexOf('\nFROM '));

/** `${NAME}` and `${NAME:-default}` as Compose reads them, also one inside another. */
function interpolate(text: string, env: Record<string, string> = {}): string {
  const inner = /\$\{(\w+)(?::-([^${}]*))?\}/;
  let result = text;
  while (inner.test(result)) {
    result = result.replace(inner, (_all, name, fallback) => env[name] || (fallback ?? ''));
  }
  return result;
}
const environment = (env?: Record<string, string>) =>
  Object.fromEntries(
    Object.entries(app.environment ?? {}).map(([name, value]) => [name, interpolate(value, env)]),
  );

/** NAME=value pairs of the ENV lines, with their line breaks. */
const imageEnvironment = Object.fromEntries(
  [...image.replace(/\\\n/g, ' ').matchAll(/^ENV (.*)$/gm)].flatMap(([, pairs]) =>
    pairs
      .trim()
      .split(/\s+/)
      .map((pair) => pair.split('=') as [string, string]),
  ),
);

/** The rules of .dockerignore: `*` stops at a slash, `**` does not, the last match wins. */
function inBuild(file: string): boolean {
  const parents = file.split('/').map((_, i, parts) => parts.slice(0, i + 1).join('/'));
  let included = true;
  for (const line of read('.dockerignore').split('\n')) {
    const rule = line.trim();
    if (!rule || rule.startsWith('#')) continue;
    const pattern = rule
      .replace(/^!/, '')
      .replace(/[.+^$()|[\]\\]/g, '\\$&')
      .replace(/\*\*\/|\*/g, (stars) => (stars === '*' ? '[^/]*' : '(?:.*/)?'));
    if (parents.some((parent) => new RegExp(`^${pattern}$`).test(parent))) {
      included = rule.startsWith('!');
    }
  }
  return included;
}

afterEach(() => vi.unstubAllEnvs());

describe('docker-compose.yml', () => {
  it('opens one port, only for this computer', () => {
    expect(app.ports?.map((port) => interpolate(port))).toEqual(['127.0.0.1:3030:5000']);
    expect(app.ports?.map((port) => interpolate(port, { GENREADY_PORT: '3031' }))).toEqual([
      '127.0.0.1:3031:5000',
    ]);
    expect(db).not.toHaveProperty('ports');
    expect(extractor).not.toHaveProperty('ports');
  });

  it('downloads the images and builds nothing', () => {
    expect(Object.values(compose.services).filter((service) => service.build)).toEqual([]);
    expect(interpolate(app.image!)).toBe('ghcr.io/genready/genready:latest');
    expect(interpolate(extractor.image!)).toBe('ghcr.io/genready/extractor:latest');
    expect(interpolate(app.image!, { GENREADY_VERSION: '0.1.0' })).toMatch(/:0\.1\.0$/);
  });

  it('names the start command that ends when the app cannot start', () => {
    const files = [
      'docker-compose.yml',
      'docker-compose.build.yml',
      'README.md',
      'docs/development.md',
    ];
    const commands = files.flatMap((file) => read(file).match(/docker compose .*up -d.*/g) ?? []);
    // One in each file, and a second one in the README for Windows.
    expect(commands).toHaveLength(5);
    for (const command of commands) expect(command).toMatch(/ up -d --wait --wait-timeout 300$/);
  });

  it('keeps the logs small', () => {
    for (const service of Object.values(compose.services)) {
      expect(service.logging).toEqual({
        driver: 'json-file',
        options: { 'max-size': '10m', 'max-file': '3' },
      });
    }
  });

  it('starts without a .env file, and gives the app the values of one', () => {
    expect(app.env_file).toEqual([{ path: '.env', required: false }]);
    // `${NAME:?text}` and `${NAME}` would need a value.
    const variables = read('docker-compose.yml').match(/\$\{\w+[^}]?[^}]?/g) ?? [];
    expect(variables.length).toBeGreaterThan(0);
    for (const variable of variables) expect(variable).toMatch(/:-$/);
  });

  it('sets the address from the port, and lets APP_BASE_URL win', () => {
    expect(environment().APP_BASE_URL).toBe(DEFAULT_SELF_HOST_ADDRESS);
    expect(environment({ GENREADY_PORT: '3031' }).APP_BASE_URL).toBe('http://localhost:3031');
    const own = 'https://genready.example.com';
    expect(environment({ APP_BASE_URL: own }).APP_BASE_URL).toBe(own);
  });

  it('trusts one proxy, also when the line in .env is empty', () => {
    expect(environment({ TRUST_PROXY: '' }).TRUST_PROXY).toBe('1');
  });

  it('keeps the start jobs on, whatever .env says', () => {
    expect(environment({ PRERENDER_SERVER: '1' }).PRERENDER_SERVER).toBe('0');
  });

  // A line in .env wins over the image, also an empty one.
  it('repeats the values of the image that a .env file must not change', () => {
    const { PLAYWRIGHT_BROWSERS_PATH, ...fixed } = imageEnvironment;
    expect(PLAYWRIGHT_BROWSERS_PATH).toBe('/ms-playwright');
    expect(fixed).toEqual({
      NODE_ENV: 'production',
      HOST: '0.0.0.0',
      PORT: '5000',
      SELF_HOSTED: '1',
      SSR_ROUTES: '*',
      PLAYWRIGHT_ENABLED: 'true',
    });
    expect(environment()).toMatchObject(fixed);
  });

  it.each([undefined, 'p@ss/w:rd#1%'])(
    'signs in to the database with the password %j',
    async (own) => {
      const env = own ? { POSTGRES_PASSWORD: own } : undefined;
      const { DATABASE_URL, DATABASE_DRIVER, PGPASSWORD } = environment(env);
      // A DATABASE_DRIVER in .env is for another database.
      expect(DATABASE_DRIVER).toBe('pg');
      vi.stubEnv('DATABASE_URL', DATABASE_URL);
      vi.stubEnv('DATABASE_DRIVER', DATABASE_DRIVER);
      vi.stubEnv('PGPASSWORD', PGPASSWORD);
      vi.resetModules();
      const { databaseDriver, pool } = await import('../db');
      expect(databaseDriver).toBe('pg');
      // What the pool makes for a new connection. It connects to nothing here.
      const { Client, options } = pool as unknown as {
        Client: new (options: object) => { password: string };
        options: object;
      };
      const client = new Client(options);
      expect(client).toMatchObject({ host: 'db', user: 'genready', database: 'genready' });
      expect(client.password).toBe(interpolate(db.environment!.POSTGRES_PASSWORD, env));
      expect(client.password).toBe(own ?? 'genready');
    },
  );

  it('keeps every folder with data in a volume', () => {
    const folders = Object.values(compose.services).flatMap((service) => service.volumes ?? []);
    expect(folders.map((volume) => volume.split(':')[1]).sort()).toEqual([
      '/app/attached_assets/uploads',
      '/app/data',
      '/app/secrets',
      '/app/uploads',
      '/var/lib/postgresql/data',
    ]);
    const names = folders.map((volume) => volume.split(':')[0]);
    expect(names.sort()).toEqual(Object.keys(compose.volumes).sort());
  });

  it('starts the app when the database is ready, and gives scans time to end', () => {
    expect(app.depends_on?.db.condition).toBe('service_healthy');
    expect(db.healthcheck?.test).toContain('pg_isready');
    expect(app.init).toBe(true);
    // gracefulShutdown in server/index.ts waits 30 seconds for running scans.
    expect(parseInt(app.stop_grace_period ?? '', 10)).toBeGreaterThan(30);
    for (const service of Object.values(compose.services)) {
      expect(service.restart).toBe('unless-stopped');
    }
  });
});

describe('docker-compose.build.yml', () => {
  const build = parse(read('docker-compose.build.yml')) as ComposeFile;

  it('builds both images under their own names, with their own data', () => {
    expect(build.name).not.toBe(compose.name);
    expect(Object.keys(build.services)).toEqual(['app', 'extractor']);
    for (const service of Object.values(build.services)) {
      expect(service.build).toBeTruthy();
      expect(service.pull_policy).toBe('build');
      expect(service.image).not.toContain('ghcr.io');
    }
  });

  it('has the address of its own port, not the one that .env gives `npm run dev`', () => {
    const address = build.services.app.environment?.APP_BASE_URL;
    expect(address).toBe('http://localhost:${GENREADY_PORT:-3030}');
  });
});

describe('the images', () => {
  it('have a health check that gives a slow start enough time', () => {
    const seconds = (file: string) =>
      Number(/^HEALTHCHECK .*--start-period=(\d+)s/m.exec(read(file))?.[1]);
    // 60 seconds for the database, then the tables, then the rest of the start.
    expect(seconds('Dockerfile')).toBeGreaterThanOrEqual(180);
    expect(seconds('Dockerfile.extractor')).toBeGreaterThanOrEqual(30);
    // Served last (server/static.ts), so an answer means that the pages are ready too.
    expect(image).toContain('http://127.0.0.1:5000/favicon.png');
    expect(existsSync(path.join(ROOT, 'client/public/favicon.png'))).toBe(true);
  });

  it('run as a normal user that owns every folder the server writes to', () => {
    const user = image.indexOf('\nUSER node');
    expect(user).toBeGreaterThan(-1);
    expect(image.slice(user)).not.toMatch(/^(RUN|COPY|USER root)/m);
    const folders = /mkdir -p ([^&\\]*)/.exec(image)?.[1].trim().split(/\s+/);
    const mounted = (app.volumes ?? []).map((volume) => volume.split(':/app/')[1]);
    expect(folders?.sort()).toEqual([...mounted, 'cache'].sort());
    expect(image).toMatch(/chown -R node:node secrets/);
  });

  it('do not build with the steps of the cloud', () => {
    const { scripts } = JSON.parse(read('package.json')) as { scripts: Record<string, string> };
    expect(dockerfile).toContain('RUN npm run build:image');
    expect(scripts['build:image']).not.toMatch(/prerender|prune-assets/);
    // The deploy of the cloud runs this one.
    expect(scripts.build).toBe(
      'vite build && node scripts/prune-assets.cjs && vite build --ssr src/entry-server.tsx --outDir ../dist/server && node build-server.js && node scripts/prerender.cjs',
    );
  });

  it('pin every package of the extractor', () => {
    const packages = read('requirements-extractor.txt')
      .split('\n')
      .filter((line) => line && !line.startsWith('#'));
    expect(packages.length).toBeGreaterThan(4);
    for (const line of packages) expect(line).toMatch(/^[a-z0-9-]+==[0-9][\w.]*$/);
  });
});

describe('.dockerignore', () => {
  const tracked = execFileSync('git', ['ls-files'], { cwd: ROOT, encoding: 'utf8' })
    .split('\n')
    .filter(Boolean);

  it('lets in every file that a COPY names', () => {
    const sources = [dockerfile, read('Dockerfile.extractor')]
      .flatMap((text) => [...text.matchAll(/^COPY (?!--from)(.*)$/gm)])
      .flatMap(([, line]) => line.trim().split(/\s+/).slice(0, -1))
      .filter((source) => source !== '.')
      .map((source) => source.replace(/^\.\/|\/$/g, ''));
    expect(sources).toContain('migrations/selfhost');
    expect(sources).toContain('server/ee/LICENSE');
    for (const source of sources) {
      const files = tracked.filter((file) => file === source || file.startsWith(`${source}/`));
      expect(files.length, source).toBeGreaterThan(0);
      for (const file of files) expect(inBuild(file), file).toBe(true);
    }
  });

  it('lets in the sources of the app', () => {
    const sources = tracked.filter(
      (file) =>
        /^(client|server|shared|build-plugins)\//.test(file) &&
        !/\.test\.tsx?$|^server\/tests\//.test(file),
    );
    expect(sources.length).toBeGreaterThan(500);
    expect(sources.filter((file) => !inBuild(file))).toEqual([]);
  });

  it.each([
    '.env',
    '.env.example',
    '.env.cloud.example',
    '.env.production',
    'server/.env',
    'client/.env.local',
    '.git/config',
    '.claude/settings.local.json',
    '.superpowers/notes.txt',
    '.auth/state.json',
    'secrets/secrets.json',
    'data/app-settings.json',
    'data/secrets/secrets.json',
    'uploads/screenshots/a.png',
    'attached_assets/uploads/avatars/a.png',
    'attached_assets/uploads/logos/a.png',
    'cache/pdfs/a.pdf',
    'local.db',
    'server/local.db',
    'cookies.txt',
    'server.pem',
    'node_modules/a/index.js',
    'client/node_modules/a/index.js',
    'dist/index.js',
    'server/tests/a.test.ts',
    'client/src/pages/a.test.tsx',
    'a-new-folder/a.txt',
  ])('keeps out %s', (file) => {
    expect(inBuild(file)).toBe(false);
  });
});
