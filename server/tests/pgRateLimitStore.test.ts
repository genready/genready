import { describe, it, expect, vi, beforeEach } from 'vitest';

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
});
