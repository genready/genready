import { describe, it, expect, vi } from 'vitest';
import express from 'express';
import request from 'supertest';
import { createRequestLogger } from './requestLogger';

const TOKEN = 'Zk3-_aB9'.repeat(5) + 'xyz';

describe('request logger', () => {
  const run = async (path: string, method: 'get' | 'post' = 'post') => {
    const write = vi.fn();
    const app = express();
    app.use(createRequestLogger(write));
    app.all('/api/ee/invites/:token/:action', (_req, res) => res.status(201).json({ ok: true }));
    await request(app)[method](path);
    return write.mock.calls.map((c) => String(c[0]));
  };

  it('logs the path of an invite call without its token', async () => {
    const lines = await run(`/api/ee/invites/${TOKEN}/accept`);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/^POST \/api\/ee\/invites\/:token\/accept 201 in /);
    expect(lines[0]).not.toContain(TOKEN);
  });

  it('does not log a path outside /api', async () => {
    expect(await run('/other', 'get')).toEqual([]);
  });
});
