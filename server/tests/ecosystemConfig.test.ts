import { describe, it, expect } from 'vitest';
import { createRequire } from 'module';
import path from 'path';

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

describe('ecosystem.config.cjs', () => {
  it('ships with SSR disabled', () => {
    expect(genready).toBeDefined();
    expect(genready.env.SSR_ROUTES).toBe('');
  });

  it('still declares SSR_ROUTES so enabling it is a one-line edit', () => {
    expect(Object.keys(genready.env)).toContain('SSR_ROUTES');
  });

  it('keeps the single fork instance the startup jobs require', () => {
    expect(genready.instances).toBe(1);
    expect(genready.exec_mode).toBe('fork');
  });
});
