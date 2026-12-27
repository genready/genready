import { describe, it, expect, vi } from 'vitest';
import { createRequire } from 'module';
import path from 'path';
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';

// server/ssr/routes.ts imports the storage layer, which imports ../db and
// throws without DATABASE_URL. Only the route patterns are needed here.
vi.mock('../db', () => ({ db: {}, pool: {} }));

// C2 regression coverage.
//
// The deploy workflow runs `pm2 startOrRestart ecosystem.config.cjs
// --update-env`, which rebuilds the process env from this file. Whatever
// SSR_ROUTES holds here is what production runs the moment the branch merges,
// with no human in the loop. The staged rollout is explicitly a human
// decision, so the committed value must stay empty (rollout step 1) and the
// key must stay declared so advancing is a one-line edit.
//
// The key is set AFTER the dotenv spread, so it also wins over .env - which
// is why asserting the resolved value here is the real check.

const require = createRequire(import.meta.url);
const config = require(path.resolve(process.cwd(), 'ecosystem.config.cjs'));

const genready = config.apps.find((a: { name: string }) => a.name === 'genready');

// SSR rollout steps.
// Advancing means moving to the next entry here and in ecosystem.config.cjs,
// so what is live stays reviewable in a diff rather than ambient.
const ROLLOUT_STEPS = [
  '', // step 1 - SSR off entirely
  '/privacy,/terms,/support,/refund', // step 2 - static pages, no data
  '/privacy,/terms,/support,/refund,/pricing,/docs/api,/docs/mcp', // step 3
  '/privacy,/terms,/support,/refund,/pricing,/docs/api,/docs/mcp,/blog,/help,/blog/:slug,/help/:slug', // step 4
  '*', // step 5 - everything
];

describe('ecosystem.config.cjs', () => {
  it('has SSR set to a deliberate rollout step, not an ad hoc value', () => {
    expect(genready).toBeDefined();
    expect(ROLLOUT_STEPS).toContain(genready.env.SSR_ROUTES);
  });

  it('only enables routes that actually exist', async () => {
    const value: string = genready.env.SSR_ROUTES;
    if (!value || value === '*') return;

    const { SSR_ROUTES } = await import('../ssr/routes');
    const known = new Set(SSR_ROUTES.map((r) => r.pattern));

    // A typo like `/pivacy` matches nothing and silently renders no pages
    // rather than failing loudly, so it has to be caught here.
    for (const pattern of value.split(',').map((s) => s.trim())) {
      expect(known, `${pattern} is not a real SSR route`).toContain(pattern);
    }
  });

  it('still declares SSR_ROUTES so enabling it is a one-line edit', () => {
    expect(Object.keys(genready.env)).toContain('SSR_ROUTES');
  });

  // A self-hosted copy changes its own tables at start. The production database
  // must never get that, whatever the .env file on the server says. Without the
  // start jobs no scheduled scan runs, and /health still says ok. The test
  // runs a copy of the file next to its own .env, never the real one.
  it.each([
    ['turns the self-host mode off', 'SELF_HOSTED'],
    ['keeps the start jobs on', 'PRERENDER_SERVER'],
  ])('%s, also when .env has %s=1', (_, name) => {
    const folder = mkdtempSync(path.join(tmpdir(), 'genready-ecosystem-'));
    try {
      const copy = path.join(folder, 'ecosystem.config.cjs');
      copyFileSync(path.resolve(process.cwd(), 'ecosystem.config.cjs'), copy);
      writeFileSync(path.join(folder, '.env'), `${name}=1\nFROM_FILE=yes\n`);
      const app = require(copy).apps.find((a: { name: string }) => a.name === 'genready');
      expect(app.env).toMatchObject({ FROM_FILE: 'yes', [name]: '0' });
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  });

  it('keeps the single fork instance the startup jobs require', () => {
    expect(genready.instances).toBe(1);
    expect(genready.exec_mode).toBe('fork');
  });

  // Section-scoped analysis rollout. Same reasoning as SSR_ROUTES above:
  // this file is what --update-env applies in production, so the committed
  // value must always be one the code understands. The feature was enabled
  // deliberately on 2026-08-25; the earlier assertion pinning it to 'off'
  // was removed then, having served its purpose, exactly as SSR_ROUTES has
  // no pinned-value test now that it runs enabled.
  it('gives running scans time to finish before PM2 kills the process', () => {
    const app = config.apps.find((a: { name: string }) => a.name === 'genready');
    const index = readFileSync(path.resolve(process.cwd(), 'server/index.ts'), 'utf8');
    const jobWaitMs = Number(/waitForJobCompletion\((\d+)\)/.exec(index)?.[1]);
    expect(jobWaitMs).toBeGreaterThan(0);
    // The wait for scans, plus room to close the browser and the database pool.
    expect(app.kill_timeout).toBeGreaterThanOrEqual(jobWaitMs + 5000);
  });

  it('signals only the app on stop, so the browser lives until the scans are done', () => {
    const app = config.apps.find((a: { name: string }) => a.name === 'genready');
    expect(app.treekill).toBe(false);
  });

  // Node must hit its own limit, and collect garbage harder, before PM2
  // restarts the process for its size. The rest of the size is outside the
  // heap: buffers, compiled code and the memory that malloc keeps.
  it('gives node a heap limit well below the size at which PM2 restarts it', () => {
    const [, heapMb] = /^--max-old-space-size=(\d+)$/.exec(genready.node_args) ?? [];
    expect(Number(heapMb)).toBe(1000);
    expect(parseInt(genready.max_memory_restart, 10)).toBeGreaterThanOrEqual(Number(heapMb) + 400);
  });

  it('limits the memory that malloc keeps, also when .env has another value', () => {
    expect(genready.env.MALLOC_ARENA_MAX).toBe('2');
    const source = readFileSync(path.resolve(process.cwd(), 'ecosystem.config.cjs'), 'utf8');
    expect(source.indexOf('MALLOC_ARENA_MAX:')).toBeGreaterThan(source.indexOf('...dotenv'));
  });

  it('only allows documented SECTION_ANALYSIS values', () => {
    const value = genready.env.SECTION_ANALYSIS;
    expect(['on', 'off']).toContain(value);
  });

  it('still declares SECTION_ANALYSIS so enabling it is a one-line edit', () => {
    expect(Object.keys(genready.env)).toContain('SECTION_ANALYSIS');
  });
});
