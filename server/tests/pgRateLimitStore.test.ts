import { describe, it, expect, vi, beforeEach } from 'vitest';
import express from 'express';
import request from 'supertest';
import rateLimit from 'express-rate-limit';

const { mockExecute } = vi.hoisted(() => ({ mockExecute: vi.fn() }));

vi.mock('../db', () => ({
  db: { execute: mockExecute },
}));

import { PgRateLimitStore } from '../middleware/pgRateLimitStore';

describe('PgRateLimitStore', () => {
  beforeEach(() => {
    mockExecute.mockReset();
  });

  it('increments and returns totalHits + resetTime from the upsert', async () => {
    const resetAt = new Date(Date.now() + 60_000);
    mockExecute.mockResolvedValueOnce({ rows: [{ hits: 3, reset_at: resetAt.toISOString() }] });

    const store = new PgRateLimitStore('test');
    store.init({ windowMs: 60_000 } as any);
    const result = await store.increment('1.2.3.4');

    expect(result.totalHits).toBe(3);
    expect(result.resetTime).toBeInstanceOf(Date);
    expect(mockExecute).toHaveBeenCalledOnce();
  });

  it('fails open (totalHits 1) when the DB is unavailable', async () => {
    mockExecute.mockRejectedValueOnce(new Error('connection refused'));

    const store = new PgRateLimitStore('test');
    store.init({ windowMs: 60_000 } as any);
    const result = await store.increment('1.2.3.4');

    expect(result.totalHits).toBe(1);
  });

  it('namespaces keys with the prefix', async () => {
    mockExecute.mockResolvedValueOnce({ rows: [{ hits: 1, reset_at: new Date().toISOString() }] });
    const store = new PgRateLimitStore('ping');
    store.init({ windowMs: 60_000 } as any);
    await store.increment('1.2.3.4');

    const sqlArg = mockExecute.mock.calls[0][0];
    // drizzle SQL object — check the bound params include the prefixed key
    expect(JSON.stringify(sqlArg)).toContain('ping:1.2.3.4');
  });

  // express-rate-limit groups its double-count check by store.prefix (or by
  // the class name when there is none). Two limiters with one key but
  // different prefixes are two counts, not one key counted twice.
  it('gives the library its prefix, so two limiters on one key are not a double count', async () => {
    mockExecute.mockResolvedValue({
      rows: [{ hits: 1, reset_at: new Date(Date.now() + 60_000).toISOString() }],
    });
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const limiter = (prefix: string) =>
      rateLimit({
        windowMs: 60_000,
        limit: 10,
        store: new PgRateLimitStore(prefix),
        keyGenerator: () => 'same-key',
      });
    const app = express();
    app.get('/t', limiter('one'), limiter('two'), (_req, res) => res.json({ ok: true }));

    expect((await request(app).get('/t')).status).toBe(200);

    const codes = error.mock.calls.map((c) => (c[0] as { code?: string })?.code);
    expect(codes).not.toContain('ERR_ERL_DOUBLE_COUNT');
    expect(new PgRateLimitStore('one').prefix).toBe('one:');
    error.mockRestore();
  });
});
