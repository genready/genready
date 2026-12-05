import { describe, it, expect, vi } from 'vitest';
import { EventEmitter } from 'node:events';
import { requestSizeLimit } from '../middleware/requestLimits';

// Security audit run-3: requestSizeLimit added each request's declared
// Content-Length to one process-wide counter and answered 503 for everyone
// once the sum passed 100 MB. A request that ended in a disconnect (or in the
// 503 itself) never gave its bytes back, so one anonymous client could make
// the whole API answer 503.
const call = (ip: string, length: number, type = 'application/octet-stream') => {
  const res = Object.assign(new EventEmitter(), {
    statusCode: 200,
    status: vi.fn(function (this: any, code: number) {
      this.statusCode = code;
      return this;
    }),
    json: vi.fn(),
  });
  const next = vi.fn();
  const req = { ip, headers: { 'content-length': String(length), 'content-type': type } };
  requestSizeLimit()(req as any, res as any, next);
  return { res, next };
};

describe('requestSizeLimit', () => {
  it('one client cannot make another client get 503', () => {
    for (let i = 0; i < 15; i++) {
      call('203.0.113.9', 10 * 1024 * 1024).res.emit('close'); // held or aborted, never 'finish'
    }
    const victim = call('198.51.100.7', 100);
    expect(victim.next).toHaveBeenCalled();
    expect(victim.res.statusCode).toBe(200);
  });

  it('still answers 413 when the declared size is over the limit for its type', () => {
    const big = call('198.51.100.7', 2 * 1024 * 1024, 'application/json');
    expect(big.res.statusCode).toBe(413);
    expect(big.next).not.toHaveBeenCalled();
  });
});
