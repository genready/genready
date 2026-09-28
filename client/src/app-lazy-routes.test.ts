import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';

/**
 * App.tsx lazy-loads every page that is not server-rendered, to keep the
 * bundle public visitors download small (launch checklist OPS-01). The cost
 * of getting that wrong is silent: entry-server.tsx uses synchronous
 * renderToString, which renders an empty Suspense placeholder for a lazy
 * component, so a crawler would receive a blank page with HTTP 200.
 *
 * This reads the SSR route table and App.tsx and fails if any server-rendered
 * route resolves to a lazy component.
 */

const ROOT = path.resolve(__dirname, '..', '..');
const app = fs.readFileSync(path.join(ROOT, 'client/src/App.tsx'), 'utf8');
const ssr = fs.readFileSync(path.join(ROOT, 'server/ssr/routes.ts'), 'utf8');

function ssrPatterns(): string[] {
  const patterns = [...ssr.matchAll(/staticRoute\('([^']+)'\)/g)].map((m) => m[1]);
  for (const m of ssr.matchAll(/listRoute\('(\w+)'\)/g)) patterns.push(`/${m[1]}`);
  for (const m of ssr.matchAll(/articleRoute\('(\w+)'\)/g)) patterns.push(`/${m[1]}/:slug`);
  return patterns;
}

/** Component names App.tsx creates with lazy(), plus the suspended() wrappers around them. */
function lazyNames(): Set<string> {
  const names = new Set([...app.matchAll(/const (\w+) = lazy\(/g)].map((m) => m[1]));
  for (const m of app.matchAll(/const (\w+) = suspended\((\w+)\)/g)) {
    if (names.has(m[2])) names.add(m[1]);
  }
  return names;
}

function componentFor(routePath: string): string | undefined {
  const escaped = routePath.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return app.match(new RegExp(`<Route path="${escaped}" component=\\{(\\w+)\\}`))?.[1];
}

describe('App.tsx code splitting', () => {
  it('finds the SSR routes it checks', () => {
    expect(ssrPatterns().length).toBeGreaterThanOrEqual(10);
  });

  it('never lazy-loads a server-rendered route', () => {
    const lazy = lazyNames();
    const offenders = ssrPatterns()
      .map((p) => ({ path: p, component: componentFor(p) }))
      .filter(({ component }) => !component || lazy.has(component));
    // A missing component means the route is not a plain `component={X}`
    // route any more, so this test can no longer vouch for it either.
    expect(offenders).toEqual([]);
  });

  it('keeps the signed-in pages out of the main bundle', () => {
    const lazy = lazyNames();
    for (const p of [
      '/report/:jobId',
      '/domains/:id',
      '/profile',
      '/auth/login',
      '/print/report/:jobId',
    ]) {
      expect(lazy.has(componentFor(p) ?? ''), p).toBe(true);
    }
  });
});
