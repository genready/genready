import { beforeEach, describe, expect, it, vi } from 'vitest';
import cookieParser from 'cookie-parser';
import express from 'express';
import request from 'supertest';

/**
 * The server counts a started scan itself. The browser did it before the scan
 * was accepted, and it sent the scanned address.
 */

const h = vi.hoisted(() => ({ scansToday: 0, trackEvent: vi.fn(), account: undefined as unknown }));

vi.mock('../db', () => ({ db: {}, pool: {} }));
vi.mock('../storage', () => ({
  storage: {
    incrementAnonymousScan: async () => ++h.scansToday,
    createAnalysisReport: async () => ({ id: 'job-1' }),
  },
}));
vi.mock('../services/analyticsService', () => ({ trackEvent: h.trackEvent }));
vi.mock('../utils/urlSecurity', () => ({
  validateURL: async (url: string) => ({ isValid: true, sanitizedUrl: url }),
  logSuspiciousURL: vi.fn(),
}));
vi.mock('../workers/analysisWorker', () => ({
  startAnalysisWorker: vi.fn(),
  captureScreenshot: vi.fn(),
}));
vi.mock('../services/ai', () => ({ aiService: {} }));
vi.mock('../services/pdfRender', () => ({ renderPdf: vi.fn() }));
vi.mock('../services/usageService', () => ({ countTodayNonCachedReports: async () => 0 }));
vi.mock('../auth', () => {
  const next = (_req: unknown, _res: unknown, go: () => void) => go();
  return {
    authenticateToken: next,
    requireAdmin: next,
    optionalAuthenticateToken: (req: Record<string, unknown>, _res: unknown, go: () => void) => {
      if (h.account) Object.assign(req, { user: { id: 'member-1' }, account: h.account });
      go();
    },
  };
});

import reportsRouter from '../routes/reports';

function scan(headers: Record<string, string> = {}, body: object = {}) {
  const app = express();
  app.set('trust proxy', true);
  app.use(express.json(), cookieParser(), reportsRouter);
  return request(app)
    .post('/api/analyze')
    .set({ Host: 'genready.ai', 'X-Forwarded-For': '203.0.113.7', 'User-Agent': 'Firefox' })
    .set(headers)
    .send({ url: 'https://scanned.example/secret', ...body });
}

const stored = () => h.trackEvent.mock.calls.map(([event]) => event);

beforeEach(() => {
  h.scansToday = 0;
  h.account = undefined;
  h.trackEvent.mockReset().mockResolvedValue(undefined);
});

describe('scan_started', () => {
  it('names the page that started the scan, and nothing of the scanned address', async () => {
    const res = await scan({
      Referer: 'https://genready.ai/wordpress?x=1',
      Cookie: 'gr_internal=1',
    });

    expect(res.body).toEqual({ jobId: 'job-1' });
    expect(stored()).toEqual([
      expect.objectContaining({
        eventType: 'scan_started',
        eventData: { page: '/wordpress' },
        ipAddress: '203.0.113.7',
        userAgent: 'Firefox',
        signals: expect.objectContaining({ internalBrowser: true }),
      }),
    ]);
    expect(JSON.stringify(stored())).not.toContain('scanned.example');
  });

  it('keeps the route of a report page and not its id', async () => {
    const id = '3f2b8c1e-5a47-4d0b-9c36-7e1f0a2b4c5d';
    await scan({ Referer: `https://genready.ai/report/${id}` });
    expect(stored()[0].eventData).toEqual({ page: '/report/:jobId' });
  });

  it.each<[string, Record<string, string>]>([
    ['no page', {}],
    ['something that is no address', { Referer: 'nonsense' }],
    ['another site', { Referer: 'https://other.example/private/name' }],
  ])('has no page for %s', async (_name, headers) => {
    await scan(headers);
    expect(stored()[0].eventData).toEqual({});
  });

  it('belongs to the person who scans, not to the owner of the account', async () => {
    h.account = { actorId: 'member-1', ownerId: 'owner-1', plan: 'agency10' };
    await scan();
    expect(stored()[0].userId).toBe('member-1');
  });

  it('knows a browser that software controls', async () => {
    await scan({}, { automated: true });
    expect(stored()[0].signals.automated).toBe(true);
  });

  it('is not recorded for a refused scan', async () => {
    h.scansToday = 100;
    const res = await scan();
    expect(res.status).toBe(429);
    expect(h.trackEvent).not.toHaveBeenCalled();
  });

  it('never fails the scan', async () => {
    h.trackEvent.mockRejectedValue(new Error('db down'));
    const res = await scan();
    expect(res.body).toEqual({ jobId: 'job-1' });
  });
});
