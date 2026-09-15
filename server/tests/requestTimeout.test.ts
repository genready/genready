import { describe, it, expect } from 'vitest';
import express from 'express';
import request from 'supertest';
import { requestTimeout } from '../middleware/requestLimits';
import { ANALYZE_SYNC_WAIT_MS, REQUEST_TIMEOUT_OVERRIDES } from '../config/requestTimeouts';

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
});

describe('request timeout overrides', () => {
  it("outlast the analyze endpoint's documented synchronous wait", () => {
    const analyze = REQUEST_TIMEOUT_OVERRIDES.find(
      (o) => o.method === 'POST' && o.path === '/api/v1/analyze',
    );

    expect(analyze).toBeDefined();
    expect(analyze!.timeoutMs).toBeGreaterThan(ANALYZE_SYNC_WAIT_MS);
  });
});
