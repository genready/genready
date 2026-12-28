import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';

import { usesAppLayout } from '../client/src/lib/app-paths';
import { APP_ROUTE_PATTERNS, isKnownAppPath } from './appRoutes';
import { SITE_PART_NAMES } from './siteParts';

const ROOT = path.resolve(__dirname, '..');

function routePaths(file: string): string[] {
  const source = fs.readFileSync(path.join(ROOT, file), 'utf8');
  return [...source.matchAll(/<Route\s+path="([^"]+)"/g)].map((m) => m[1]);
}

const APP = 'client/src/App.tsx';
const LAYOUT = 'client/src/layouts/dashboard-layout.tsx';

describe('APP_ROUTE_PATTERNS', () => {
  // A client route missing here would render fine but answer HTTP 404, so
  // crawlers would drop the page. This is the guard against that drift.
  it('covers every top-level client route', () => {
    const missing = routePaths(APP).filter((p) => !APP_ROUTE_PATTERNS.includes(p));
    expect(missing).toEqual([]);
  });

  it('covers every route of the app layout', () => {
    expect(routePaths(LAYOUT).filter((p) => !APP_ROUTE_PATTERNS.includes(p))).toEqual([]);
  });

  // App.tsx gives these addresses to the layout before it looks at its own routes.
  it('has each route in the file that renders it', () => {
    expect(routePaths(LAYOUT).filter((p) => !usesAppLayout(p))).toEqual([]);
    expect(routePaths(APP).filter(usesAppLayout)).toEqual([]);
  });

  it('lists no route the client does not have', () => {
    const client = new Set([...routePaths(APP), ...routePaths(LAYOUT)]);
    expect(APP_ROUTE_PATTERNS.filter((p) => !client.has(p))).toEqual([]);
  });
});

describe('isKnownAppPath', () => {
  it('matches params, trailing slashes, case, query and hash', () => {
    for (const p of [
      '/',
      '/report/abc-123',
      '/domains/7/analyze',
      '/dashboard/report/abc',
      '/dashboard/scans',
      '/dashboard/domains/7/analyze?sa=9',
      '/dashboard/domains/7/Issues/',
      ...SITE_PART_NAMES.map((part) => `/dashboard/domains/7/${part}`),
      '/Pricing',
      '/pricing/',
      '/docs/mcp?client=cursor',
      '/settings/team',
      '/clients',
      '/client',
      '/client/sites/abc-123',
      '/print/client-report/0b7e0a5e-1c1f-4b7e-9a11-3f0c8f1d2a44',
      '/invite/abc-123_XYZ',
      '/help/getting-started#top',
    ]) {
      expect(isKnownAppPath(p), p).toBe(true);
    }
  });

  it('rejects unknown paths and extra segments', () => {
    for (const p of [
      '/nope',
      '/pricing/extra',
      '/blog/a/b',
      '/report',
      '/r/abc',
      '/admin-guide',
      '/dashboard/domains/7/nope',
      '/dashboard/domains/7/overview',
      '/dashboard/domains/7/issues/2',
      '/domains/7/issues',
      '//',
    ]) {
      expect(isKnownAppPath(p), p).toBe(false);
    }
  });
});
