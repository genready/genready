import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import request from 'supertest';

// Through a published port of Docker, every direct visitor of a self-hosted
// copy has the address of the Docker gateway. A block of that address would
// lock out its only user, for up to 30 days.
const h = vi.hoisted(() => ({
  checkIpBlocked: vi.fn(async () => ({ isBlocked: true, reason: 'an old block' })),
  recordViolation: vi.fn(async () => ({ blocked: false })),
}));
vi.mock('../services/ipBlockService', () => ({ ipBlockService: h }));
vi.mock('../services/securityLogger', () => ({
  securityLogger: { log: vi.fn(async () => {}), logRateLimit: vi.fn(), logLoginFailure: vi.fn() },
}));
vi.mock('../services/alertService', () => ({ alertService: {} }));

import {
  attackDetectionMiddleware,
  handleAuthFailure,
  handleRateLimitViolation,
  ipBlockingMiddleware,
} from '../middleware/securityMiddleware';

const GATEWAY = '172.18.0.1';
const ATTACK =
  '/api/x?q=' + encodeURIComponent("1' UNION SELECT password FROM users; DROP TABLE users--");

/** An app that sees `peer` at the other end of the connection. */
function app(peer: string, trustProxy: number | string = 1) {
  const server = express();
  server.set('trust proxy', trustProxy);
  server.use((req, _res, next) => {
    Object.defineProperty(req.socket, 'remoteAddress', { value: peer, configurable: true });
    next();
  });
  server.get('/api/blocked', ipBlockingMiddleware, (_req, res) => void res.end());
  server.get('/api/limit', async (req, res) => {
    await handleRateLimitViolation(req);
    await handleAuthFailure(req);
    res.end();
  });
  server.use(attackDetectionMiddleware, (_req, res) => void res.end());
  return server;
}

/** Can this visitor be blocked: by an old block, by an attack, and by limits? */
async function blockable(server: express.Express, forwardedFor?: string) {
  const get = (path: string) => {
    const call = request(server).get(path);
    return forwardedFor ? call.set('X-Forwarded-For', forwardedFor) : call;
  };
  const old = (await get('/api/blocked')).status === 403;
  // The one request with the attack is refused in every case.
  expect((await get(ATTACK)).status).toBe(403);
  const attack = h.recordViolation.mock.calls.length;
  await get('/api/limit');
  const limits = h.recordViolation.mock.calls.length - attack;
  return { old, attack, limits };
}
const NEVER = { old: false, attack: 0, limits: 0 };
const YES = { old: true, attack: 1, limits: 2 };

beforeEach(() => {
  h.checkIpBlocked.mockClear();
  h.recordViolation.mockClear();
  vi.stubEnv('NODE_ENV', 'production');
  vi.stubEnv('DISABLE_IP_BLOCKING', undefined);
});
afterEach(() => vi.unstubAllEnvs());

describe('in a self-hosted copy', () => {
  beforeEach(() => vi.stubEnv('SELF_HOSTED', '1'));

  it.each([GATEWAY, `::ffff:${GATEWAY}`, '192.168.1.20', 'fd00::1'])(
    'never blocks %s when it comes directly',
    async (peer) => {
      expect(await blockable(app(peer))).toEqual(NEVER);
    },
  );

  it.each(['203.0.113.9', '192.168.1.20'])('blocks %s behind a proxy', async (visitor) => {
    expect(await blockable(app(GATEWAY), visitor)).toEqual(YES);
    expect(h.checkIpBlocked).toHaveBeenCalledWith(visitor);
  });

  it('blocks a public address that comes directly', async () => {
    expect(await blockable(app('8.8.8.8'))).toEqual(YES);
  });

  // The address is then the one of the proxy, for every visitor.
  it('never blocks a proxy that TRUST_PROXY does not name', async () => {
    expect(await blockable(app(GATEWAY, 'loopback'), '203.0.113.9')).toEqual(NEVER);
  });
});

describe('in the cloud', () => {
  beforeEach(() => vi.stubEnv('SELF_HOSTED', '0'));

  it.each([GATEWAY, '203.0.113.9'])('blocks %s as before', async (peer) => {
    expect(await blockable(app(peer))).toEqual(YES);
  });
});
