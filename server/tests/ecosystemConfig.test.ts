import { describe, it, expect, vi } from 'vitest';
import { createRequire } from 'module';
import path from 'path';
import { readFileSync } from 'fs';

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

// Rollout steps from docs/superpowers/plans/2026-08-03-ssr-public-routes.md.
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

  it('only allows documented SECTION_ANALYSIS values', () => {
    const value = genready.env.SECTION_ANALYSIS;
    expect(['on', 'off']).toContain(value);
  });

  it('still declares SECTION_ANALYSIS so enabling it is a one-line edit', () => {
    expect(Object.keys(genready.env)).toContain('SECTION_ANALYSIS');
  });
});
