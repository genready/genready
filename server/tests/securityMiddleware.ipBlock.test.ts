import { describe, it, expect, vi } from 'vitest';

// Security audit run-3 (low): any path ending in .json, .txt, .xml and so on
// counted as a static asset and skipped the IP-block check, so a banned
// client still reached /api/ routes such as /api/v1/reports.json.
vi.mock('../services/ipBlockService', () => ({
  ipBlockService: { checkIpBlocked: vi.fn(async () => ({ isBlocked: true, reason: 'ban' })) },
}));
vi.mock('../services/securityLogger', () => ({ securityLogger: { log: vi.fn() } }));
vi.mock('../services/attackDetector', () => ({ attackDetector: {} }));
vi.mock('../services/alertService', () => ({ alertService: {} }));

import { ipBlockingMiddleware } from '../middleware/securityMiddleware';

const run = async (path: string) => {
  const res: any = { status: vi.fn(() => res), json: vi.fn(() => res) };
  const next = vi.fn();
  await ipBlockingMiddleware(
    { path, headers: {}, ip: '203.0.113.9', socket: {} } as any,
    res,
    next,
  );
  return { status: res.status.mock.calls[0]?.[0], passed: next.mock.calls.length > 0 };
};

describe('ipBlockingMiddleware for a banned IP', () => {
  it.each(['/api/v1/reports.json', '/api/report/x/fix-files/robots.txt', '/api/sitemap.xml'])(
    'blocks %s',
    async (path) => {
      expect(await run(path)).toEqual({ status: 403, passed: false });
    },
  );

  it.each(['/assets/app.js', '/favicon.ico'])(
    'still lets static asset %s through',
    async (path) => {
      expect((await run(path)).passed).toBe(true);
    },
  );
});
