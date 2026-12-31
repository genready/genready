import { beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import request from 'supertest';

const fail = vi.hoisted(() => async () => {
  throw new Error('Failed query: select 1\nparams: tok_123');
});
vi.mock('../auth', () => ({
  authenticateToken: (req: any, _res: unknown, next: () => void) => {
    req.user = { id: 'u1' };
    req.account = { actorId: 'u1' };
    next();
  },
}));
vi.mock('../services/webhookService', () => ({
  updateWebhook: fail,
  getWebhookDeliveries: fail,
  sendTestWebhook: fail,
}));

import webhooksRouter from '../routes/webhooks';

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

// The error tracking reads the reason of a 500 from the log line.
describe('a failed webhook route', () => {
  it.each([
    ['patch', '/api/webhooks/w1', 'Failed to update webhook'],
    ['get', '/api/webhooks/w1/deliveries', 'Failed to fetch deliveries'],
    ['post', '/api/webhooks/w1/test', 'Failed to send test webhook'],
  ] as const)('%s %s writes the reason to the log', async (method, path, what) => {
    vi.mocked(console.error).mockClear();
    const app = express().use(express.json()).use('/api/webhooks', webhooksRouter);
    const res = await request(app)[method](path).send({ active: true });
    expect(res.status).toBe(500);
    expect(vi.mocked(console.error).mock.calls).toEqual([
      [`[webhooks] ${what}:`, 'Error: Failed query: select 1'],
    ]);
  });
});
