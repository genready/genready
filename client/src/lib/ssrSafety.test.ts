import { describe, it, expect, vi } from 'vitest';
import fs from 'fs';

// The route table imports storage, which needs a database. Only the table is read.
vi.mock('../../../server/db', () => ({ db: {}, pool: {} }));
vi.mock('../../../server/storage', () => ({ storage: {} }));
import path from 'path';

describe('SSR output matches the browser', () => {
  // The server runs en-US in UTC. A bare toLocaleString() printed "1,000" on
  // the server and "1.000" in a German browser, and a date without timeZone
  // can fall on another day, so hydration failed and React rendered the whole
  // page again in the browser.
  it('server-rendered pages pin the locale and time zone they format with', async () => {
    const { SSR_ROUTES } = await import('../../../server/ssr/routes');
    // Follow local imports: the home page's "5.000 pages" came from a component.
    const root = path.resolve(__dirname, '../..');
    const resolve = (from: string, spec: string) => {
      const base = spec.startsWith('@/')
        ? path.join(root, 'src', spec.slice(2))
        : path.resolve(path.dirname(from), spec);
      return [base, `${base}.tsx`, `${base}.ts`, `${base}/index.tsx`, `${base}/index.ts`].find(
        (f) => fs.existsSync(f) && fs.statSync(f).isFile(),
      );
    };
    const seen = new Set<string>();
    const queue = SSR_ROUTES.map((r) => path.join(root, r.clientModule));
    while (queue.length) {
      const file = queue.pop()!;
      if (seen.has(file)) continue;
      seen.add(file);
      const src = fs.readFileSync(file, 'utf8');
      for (const [, spec] of src.matchAll(/from ['"]((?:@\/|\.\.?\/)[^'"]+)['"]/g)) {
        const dep = resolve(file, spec);
        if (dep) queue.push(dep);
      }
    }
    const hits = [...seen].flatMap((abs) => {
      const file = path.relative(root, abs);
      const src = fs.readFileSync(abs, 'utf8');
      return (
        [...src.matchAll(/toLocale(Date|Time)?String\(([^)]*)\)/g)]
          .filter(([, kind, args]) => (kind ? !args.includes('timeZone') : !args.trim()))
          // A "// ssr-safe: <why>" line just above marks a call that never runs on the server.
          .filter((m) => !/ssr-safe:[^\n]*\n[^\n]*$/.test(src.slice(0, m.index)))
          .map(([call]) => `${file}: ${call.replace(/\s+/g, ' ')}`)
      );
    });
    expect(hits).toEqual([]);
  });
});

describe('SSR import safety', () => {
  it('has no DOM globals in this environment', () => {
    expect(typeof window).toBe('undefined');
    expect(typeof document).toBe('undefined');
  });

  it('imports the report page without touching browser globals at module scope', async () => {
    await expect(import('../pages/report')).resolves.toBeDefined();
  });

  it('imports the article page without touching browser globals at module scope', async () => {
    await expect(import('../pages/article')).resolves.toBeDefined();
  });

  it('returns a usable session id on the server without persisting it', async () => {
    const { getSessionId } = await import('./session');
    expect(getSessionId()).toMatch(/^[0-9a-f]{64}$/);
  });

  it('clearSessionId is a no-op on the server rather than a crash', async () => {
    const { clearSessionId } = await import('./session');
    expect(() => clearSessionId()).not.toThrow();
  });
});
