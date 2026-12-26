import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { parse } from 'yaml';
import {
  CLOUD,
  cpuSets,
  isServer,
  loadOverride,
  PAGES_SUBNET,
  processSeconds,
  queueFull,
  readFields,
  SCAN_ROWS,
  seedArticles,
} from './load-copy.mjs';

const read = (file: string) => readFileSync(path.resolve(import.meta.dirname, '..', file), 'utf8');
const override = (more = {}) =>
  parse(
    loadOverride({
      hosts: ['site1-small.load-check.test'],
      cpus: 2,
      memoryMb: 1400,
      out: '/tmp/out',
      image: 'genready:test',
      ...more,
    }),
  );

describe('CLOUD', () => {
  // Read as a text: the file itself also reads the .env file.
  const production = read('ecosystem.config.cjs');

  it('has the values that production runs with', () => {
    for (const [name, value] of Object.entries(CLOUD)) {
      expect(production).toMatch(new RegExp(`^ +${name}: '${value.replace('*', '\\*')}',$`, 'm'));
    }
  });

  it('has the memory limit of production as the default', () => {
    const limit = /name: 'genready',[^]*max_memory_restart: '(\d+)M'/.exec(production)?.[1];
    expect(read('scripts/load-check.mjs')).toContain(
      `memory: { type: 'string', default: '${limit}' }`,
    );
  });
});

describe('cpuSets', () => {
  it('gives the app its own CPUs, and the rest two others', () => {
    expect(cpuSets(2)).toEqual({ app: '0-1', rest: '2-3' });
    expect(cpuSets(1.5)).toEqual({ app: '0-1', rest: '2-3' });
    expect(cpuSets(1)).toEqual({ app: '0', rest: '1-2' });
  });
});

describe('loadOverride', () => {
  const base = parse(read('docker-compose.yml'));

  it('changes the services of docker-compose.yml and adds the scanned pages', () => {
    const names = Object.keys(override().services);
    expect(names.filter((name) => !(name in base.services))).toEqual(['pages', 'proxy']);
  });

  it('limits only the app', () => {
    const { app, ...others } = override({ cpus: 1.5, memoryMb: 1000 }).services;
    expect(app).toMatchObject({ cpus: 1.5, mem_limit: '1000m', memswap_limit: '1000m' });
    expect(app.cpuset).toBe('0-1');
    for (const service of Object.values<Record<string, unknown>>(others)) {
      expect(service.cpuset).toBe('2-3');
      expect(service).not.toHaveProperty('mem_limit');
    }
  });

  it('runs as the cloud, without a key for a paid service', () => {
    const { environment } = override().services.app;
    expect(environment).toMatchObject(CLOUD);
    const own = Object.keys(environment).filter((name) => !(name in CLOUD));
    expect(own.sort()).toEqual([
      'CSRF_SECRET',
      'JWT_SECRET',
      'LOAD_PROBE_FOLDER',
      'LOAD_PROBE_WRITE_AT_MB',
      'SESSION_SECRET',
      'WEBHOOK_ENCRYPTION_KEY',
    ]);
    expect(environment.JWT_SECRET).not.toBe(override().services.app.environment.JWT_SECRET);
  });

  it('changes the memory of Node only when a run asks for it', () => {
    const { command, environment } = override().services.app;
    expect(command).toContain('--max-old-space-size=2048');
    expect(environment).not.toHaveProperty('MALLOC_ARENA_MAX');
    expect(environment).not.toHaveProperty('MAX_CONCURRENT_JOBS');
    const { app } = override({ heapMb: 700, arenas: '2', jobs: '1', listHeap: true }).services;
    expect(app.command).toContain('--max-old-space-size=700');
    expect(app.environment).toMatchObject({
      MALLOC_ARENA_MAX: '2',
      MAX_CONCURRENT_JOBS: '1',
      LOAD_PROBE_HEAP: '1',
    });
  });

  it('gives the pages a network without a way out, and opens ports only on this computer', () => {
    const { networks, services } = override();
    expect(networks.pages.internal).toBe(true);
    expect(services.pages.networks.pages.aliases).toEqual(['site1-small.load-check.test']);
    for (const port of [...services.proxy.ports, ...base.services.app.ports]) {
      expect(port).toMatch(/^127\.0\.0\.1:/);
    }
  });

  it('puts the proxy of the cloud in front of the app, at a fixed address', () => {
    const { app, proxy } = override().services;
    const address = app.networks.pages.ipv4_address;
    expect(address.startsWith(PAGES_SUBNET.replace(/0\/24$/, ''))).toBe(true);
    expect(proxy.environment.APP_ADDRESS).toBe(`${address}:5000`);
    expect(proxy.image).toMatch(/^caddy:[\d.]+-alpine@sha256:[0-9a-f]{64}$/);
    const [file] = proxy.volumes[0].split(':');
    expect(readFileSync(file, 'utf8')).toContain('reverse_proxy {$APP_ADDRESS}');
  });
});

describe('the SQL', () => {
  const schema = read('migrations/selfhost/0000_baseline.sql');
  const columns = (table: string) => {
    const [, body] = new RegExp(`CREATE TABLE "${table}" \\(([^]*?)\\n\\);`).exec(schema) ?? [];
    return new Map([...(body ?? '').matchAll(/^\t"(\w+)" (.*?),?$/gm)].map(([, n, t]) => [n, t]));
  };

  it('fills every column of an article that needs a value', () => {
    const [, names] = /INSERT INTO articles \((.*?)\)/.exec(seedArticles()) ?? [];
    const given = names.split(', ');
    const all = columns('articles');
    for (const name of given) expect(all.has(name)).toBe(true);
    const needed = [...all].filter(([, type]) => /NOT NULL/.test(type) && !/DEFAULT/.test(type));
    for (const [name] of needed) expect(given).toContain(name);
  });

  it('reads columns that exist', () => {
    const all = columns('analysis_reports');
    for (const name of [
      'id',
      'url',
      'status',
      'error_message',
      'created_at',
      'deterministic_data',
    ]) {
      expect(SCAN_ROWS).toContain(name);
      expect(all.has(name)).toBe(true);
    }
  });

  it('reads the times that the worker writes', () => {
    const worker = read('server/workers/analysisWorker.ts');
    for (const [, name] of SCAN_ROWS.matchAll(/deterministic_data->>?'(\w+)'/g)) {
      expect(worker).toMatch(new RegExp(`\\b${name}:`));
    }
  });
});

describe('the files of the kernel', () => {
  it('reads the fields of a control group', () => {
    expect(readFields('anon 4096\nfile 12\nshmem 0\n')).toEqual({ anon: 4096, file: 12, shmem: 0 });
  });

  it('reads how often the queue for new connections was full', () => {
    const file =
      'TcpExt: SyncookiesSent ListenOverflows ListenDrops\nTcpExt: 3 41 57\nIpExt: InNoRoutes\nIpExt: 9\n';
    expect(queueFull(file)).toBe(41);
    expect(queueFull(readFileSync('/proc/self/net/netstat', 'utf8'))).toBeGreaterThanOrEqual(0);
  });

  it('reads the CPU time of a process whose name has spaces', () => {
    const stat = `77 (node (a) b) S 1 ${Array.from({ length: 48 }, (_, i) => i).join(' ')}`;
    // Fields 14 and 15 are the time in the program and in the kernel.
    const fields = stat.slice(stat.lastIndexOf(')') + 2).split(' ');
    expect(processSeconds(stat)).toBeCloseTo((Number(fields[11]) + Number(fields[12])) / 100);
    expect(processSeconds(readFileSync('/proc/self/stat', 'utf8'))).toBeGreaterThan(0);
  });

  it('knows the server, not the program that starts it', () => {
    expect(isServer('node\0--import=/load/probe.mjs\0dist/index.js\0')).toBe(true);
    expect(isServer('/usr/local/bin/node\0dist/index.js\0')).toBe(true);
    expect(isServer('/sbin/docker-init\0--\0node\0dist/index.js\0')).toBe(false);
    expect(isServer('/ms-playwright/chrome-headless-shell\0--headless\0')).toBe(false);
    expect(isServer('')).toBe(false);
  });
});
