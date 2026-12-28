import { describe, it, expect, vi } from 'vitest';

vi.mock('../../server/db', () => ({ db: {}, pool: {} }));
vi.mock('../../server/storage', () => ({ storage: {} }));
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
const layout = fs.readFileSync(path.join(ROOT, 'client/src/layouts/dashboard-layout.tsx'), 'utf8');
const ssr = fs.readFileSync(path.join(ROOT, 'server/ssr/routes.ts'), 'utf8');

function ssrPatterns(): string[] {
  const patterns = [...ssr.matchAll(/staticRoute\('([^']+)'/g)].map((m) => m[1]);
  for (const m of ssr.matchAll(/listRoute\('(\w+)'\)/g)) patterns.push(`/${m[1]}`);
  for (const m of ssr.matchAll(/articleRoute\('(\w+)'\)/g)) patterns.push(`/${m[1]}/:slug`);
  return patterns;
}

/** Component names the file creates with lazy(), plus the suspended() wrappers around them. */
function lazyNames(source = app): Set<string> {
  const names = new Set([...source.matchAll(/const (\w+) = lazy\(/g)].map((m) => m[1]));
  for (const m of source.matchAll(/const (\w+) = suspended\((\w+)\)/g)) {
    if (names.has(m[2])) names.add(m[1]);
  }
  return names;
}

function componentFor(routePath: string, source = app): string | undefined {
  const escaped = routePath.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return source.match(new RegExp(`<Route path="${escaped}" component=\\{(\\w+)\\}`))?.[1];
}

describe('App.tsx code splitting', () => {
  it('finds the SSR routes it checks', () => {
    expect(ssrPatterns().length).toBeGreaterThanOrEqual(10);
  });

  // Signed-in visitors see the homepage too; the header links to the dashboard.
  it('renders the homepage at / with no dashboard redirect', () => {
    expect(componentFor('/')).toBe('HomePage');
  });

  it('lists every server-rendered route in SPLIT_ROUTES, so its chunk loads before rendering', () => {
    const table = [...app.matchAll(/\{ path: '([^']+)', route: (\w+) \}/g)].map((m) => ({
      path: m[1],
      route: m[2],
    }));
    const split = new Set([...app.matchAll(/const (\w+) = splitRoute\(/g)].map((m) => m[1]));
    const missing = ssrPatterns().filter((p) => {
      const entry = table.find((t) => t.path === p);
      if (!entry || !split.has(entry.route)) return true;
      // The route that renders the path must be the one that gets preloaded.
      const component = componentFor(p);
      return component !== entry.route;
    });
    expect(missing).toEqual([]);
  });

  it("preloads each SSR route's chunk from the module App.tsx really renders", async () => {
    vi.resetModules();
    const { SSR_ROUTES } = await import('../../server/ssr/routes');
    const table = new Map(
      [...app.matchAll(/\{ path: '([^']+)', route: (\w+) \}/g)].map((m) => [m[1], m[2]]),
    );
    const mismatched = SSR_ROUTES.filter((route) => {
      const name = table.get(route.pattern);
      const imported = name
        ? app.match(
            new RegExp(`const ${name} = splitRoute\\(\\(\\) => import\\('@/([^']+)'\\)\\)`),
          )?.[1]
        : undefined;
      return !imported || `src/${imported}.tsx` !== route.clientModule;
    }).map((r) => `${r.pattern} -> ${r.clientModule}`);
    expect(mismatched).toEqual([]);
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
    for (const m of app.matchAll(/const (\w+) = splitRoute\(/g)) lazy.add(m[1]);
    // The report page is one split route shared with the dashboard layout.
    const reportRoute = fs.readFileSync(path.join(ROOT, 'client/src/lib/report-route.ts'), 'utf8');
    if (
      app.includes("import { ReportRoute } from '@/lib/report-route'") &&
      /export const ReportRoute = splitRoute\(\(\) => import\('@\/pages\/report'\)\)/.test(
        reportRoute,
      )
    ) {
      lazy.add('ReportRoute');
    }
    for (const p of [
      '/report/:jobId',
      '/domains/:id',
      '/invite/:token',
      '/auth/login',
      '/print/report/:jobId',
    ]) {
      expect(lazy.has(componentFor(p) ?? ''), p).toBe(true);
    }
    // All other signed-in pages are in the layout, which is a chunk itself.
    expect(lazy.has('DashboardLayoutRoute')).toBe(true);
    expect(app).not.toMatch(/import [^(]* from '@\/layouts\//);
  });

  it('keeps the account pages out of the chunk of the layout', () => {
    const lazy = lazyNames(layout);
    for (const p of [
      '/profile',
      '/profile/:section',
      '/settings/team',
      '/clients',
      '/scheduled-scans',
      '/api-keys',
      '/connected-apps',
    ]) {
      expect(lazy.has(componentFor(p, layout) ?? ''), p).toBe(true);
    }
  });
});
