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
    // shortcut: reads the page files only, not the components they import; widen if a shared component formats dates.
    const files = [...new Set(SSR_ROUTES.map((r) => r.clientModule))];
    const hits = files.flatMap((file) => {
      const src = fs.readFileSync(path.resolve(__dirname, '../..', file), 'utf8');
      return [...src.matchAll(/toLocale(Date|Time)?String\(([^)]*)\)/g)]
        .filter(([, kind, args]) => (kind ? !args.includes('timeZone') : !args.trim()))
        .map(([call]) => `${file}: ${call.replace(/\s+/g, ' ')}`);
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
