import { describe, it, expect } from 'vitest';
import express from 'express';
import request from 'supertest';
import { requestTimeout } from '../middleware/requestLimits';
import {
  AI_SETUP_MAX_MS,
  ANALYZE_SYNC_WAIT_MS,
  CLIENT_REPORT_MAX_MS,
  REQUEST_TIMEOUT_OVERRIDES,
} from '../config/requestTimeouts';

function slowApp(defaultMs: number, overrides: Parameters<typeof requestTimeout>[1]) {
  const app = express();
  app.use(requestTimeout(defaultMs, overrides));
  const slow = (_req: express.Request, res: express.Response) => {
    setTimeout(() => {
      if (!res.headersSent) res.json({ ok: true });
    }, 120);
  };
  app.post('/slow', slow);
  app.get('/slow', slow);
  app.post('/other', slow);
  return app;
}

describe('requestTimeout', () => {
  // Security audit run-3: Express routes '/slow/' and '/Slow' to the same
  // handler, but the override matched the exact string, so a variant got the
  // short default, a 408, and a refunded API credit for a scan that ran.
  it('matches a path with a long slash run fast', async () => {
    const app = slowApp(40, [{ method: 'POST', path: '/slow', timeoutMs: 1_000 }]);
    const start = performance.now();
    await request(app).post(`/x${'/'.repeat(8_000)}y`);
    expect(performance.now() - start).toBeLessThan(500);
  });

  it.each(['/slow/', '/Slow', '/SLOW/'])(
    'gives the override to the path variant %s',
    async (path) => {
      const app = slowApp(40, [{ method: 'POST', path: '/slow', timeoutMs: 1_000 }]);
      expect((await request(app).post(path)).status).toBe(200);
    },
  );

  it('answers 408 when a request outlives the default timeout', async () => {
    const res = await request(slowApp(40, [])).post('/slow');
    expect(res.status).toBe(408);
  });

  it('gives a matching method and path its own, longer timeout', async () => {
    const app = slowApp(40, [{ method: 'POST', path: '/slow', timeoutMs: 1_000 }]);

    expect((await request(app).post('/slow')).status).toBe(200);
    expect((await request(app).get('/slow')).status).toBe(408);
    expect((await request(app).post('/other')).status).toBe(408);
  });

  it('a ":name" in the path of an override matches one segment, as Express does', async () => {
    const app = express();
    app.use(requestTimeout(40, [{ method: 'POST', path: '/d/:id/slow', timeoutMs: 1_000 }]));
    app.use((_req, res) => {
      setTimeout(() => {
        if (!res.headersSent) res.json({ ok: true });
      }, 120);
    });
    expect((await request(app).post('/D/1/slow/')).status).toBe(200);
    for (const path of ['/d/1/other', '/d//slow', '/d/1/2/slow', '/d/1/slow/more', '/d/slow']) {
      expect((await request(app).post(path)).status, path).toBe(408);
    }
  });
});

describe('request timeout overrides', () => {
  it("outlast the analyze endpoint's documented synchronous wait", () => {
    const analyze = REQUEST_TIMEOUT_OVERRIDES.find(
      (o) => o.method === 'POST' && o.path === '/api/v1/analyze',
    );

    expect(analyze).toBeDefined();
    expect(analyze!.timeoutMs).toBeGreaterThan(ANALYZE_SYNC_WAIT_MS);
  });

  it('gives the AI tracking setup the time of its 2 LLM calls', () => {
    const setup = REQUEST_TIMEOUT_OVERRIDES.find(
      (o) => o.method === 'POST' && o.path === '/api/domains/:id/ai-visibility/setup',
    );
    expect(setup?.timeoutMs).toBe(AI_SETUP_MAX_MS);
    expect(AI_SETUP_MAX_MS).toBeGreaterThan(2 * 60_000);
  });

  it('gives the brief write the same time as the setup', () => {
    const brief = REQUEST_TIMEOUT_OVERRIDES.find(
      (o) => o.method === 'POST' && o.path === '/api/domains/:id/ai-visibility/briefs',
    );
    expect(brief?.timeoutMs).toBe(AI_SETUP_MAX_MS);
  });

  it.each([
    '/api/ee/print/client-report/:clientId',
    '/api/ee/clients/:clientId/report.pdf',
    '/api/ee/client/report.pdf',
    '/api/v1/clients/:id/report',
  ])(
    'gives the client report GET %s 60 seconds (the print data route: queue wait plus build)',
    (path) => {
      const report = REQUEST_TIMEOUT_OVERRIDES.find((o) => o.method === 'GET' && o.path === path);
      expect(report?.timeoutMs).toBe(CLIENT_REPORT_MAX_MS);
      expect(CLIENT_REPORT_MAX_MS).toBe(60_000);
    },
  );
});
