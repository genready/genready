import { describe, it, expect, vi } from 'vitest';

// Importing server/index.ts starts the app: it listens on PORT (5000, the
// port the production process uses on this host) and starts the scheduled
// jobs. Route tests import server/auth.ts, so auth.ts must not import
// server/index.ts. It did, for authLimiter, and every full test run logged
// "listen EADDRINUSE 0.0.0.0:5000".
vi.mock('../index', () => {
  throw new Error('server/auth.ts imported server/index.ts');
});
vi.mock('../storage', () => ({ storage: {} }));
vi.mock('../db', () => ({ db: {}, pool: {} }));

describe('server/auth.ts', () => {
  it('loads without server/index.ts', async () => {
    const auth = await import('../auth');
    expect(typeof auth.authenticateToken).toBe('function');
  });
});
