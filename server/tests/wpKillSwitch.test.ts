import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import request from 'supertest';

const h = vi.hoisted(() => ({ startAnalysisWorker: vi.fn() }));

vi.mock('../db', () => ({ db: {}, pool: {} }));
vi.mock('../middleware/pgRateLimitStore', () => ({
  PgRateLimitStore: class {
    init() {}
    async increment() {
      return { totalHits: 1, resetTime: new Date(Date.now() + 60_000) };
    }
    async decrement() {}
    async resetKey() {}
  },
}));
vi.mock('../services/securityLogger', () => ({ securityLogger: { log: vi.fn() } }));
vi.mock('../workers/analysisWorker', () => ({ startAnalysisWorker: h.startAnalysisWorker }));
vi.mock('../services/emailNotifications', () => ({ sendSetPasswordEmail: vi.fn() }));
vi.mock('../routes/oauth', () => ({ issuerUrl: () => 'https://genready.ai' }));

import {
  wpOnboardingEnabled,
  WP_ONBOARDING_OFF_MESSAGE,
} from '../services/wpOnboarding/killSwitch';
import { wpTestApp } from './helpers/wpTestApp';

const original = process.env.WP_ANON_ONBOARDING;
function setSwitch(value: string | undefined): void {
  if (value === undefined) delete process.env.WP_ANON_ONBOARDING;
  else process.env.WP_ANON_ONBOARDING = value;
}

beforeEach(() => vi.clearAllMocks());
afterEach(() => setSwitch(original));

describe('wpOnboardingEnabled', () => {
  it('is on only for the exact value 1', () => {
    expect(wpOnboardingEnabled({})).toBe(false);
    expect(wpOnboardingEnabled({ WP_ANON_ONBOARDING: '0' })).toBe(false);
    expect(wpOnboardingEnabled({ WP_ANON_ONBOARDING: 'true' })).toBe(false);
    expect(wpOnboardingEnabled({ WP_ANON_ONBOARDING: ' 1' })).toBe(false);
    expect(wpOnboardingEnabled({ WP_ANON_ONBOARDING: '1' })).toBe(true);
  });
});

const ROUTES = [
  ['post', '/api/v1/wp/scans'],
  ['get', '/api/v1/wp/scans/11111111-1111-4111-8111-111111111111'],
  ['post', '/api/v1/wp/accounts'],
] as const;

async function call(method: 'get' | 'post', path: string) {
  const app = await wpTestApp();
  // A session cookie and no CSRF token: CSRF would answer 403 if it ran.
  const req = request(app)[method](path).set('Cookie', 'sessionId=abc');
  return method === 'post' ? req.send({}) : req;
}

describe('the kill switch', () => {
  it.each(ROUTES)('answers 503 on %s %s when the switch is unset', async (method, path) => {
    setSwitch(undefined);
    const res = await call(method, path);
    expect(res.status).toBe(503);
    expect(res.body.error).toEqual({
      code: 'WP_ONBOARDING_OFF',
      message: WP_ONBOARDING_OFF_MESSAGE,
    });
    expect(res.body.meta.requestId).toMatch(/^req_/);
  });

  it.each(ROUTES)('answers 503 on %s %s when the switch is 0', async (method, path) => {
    setSwitch('0');
    expect((await call(method, path)).status).toBe(503);
  });

  it('uses the exact text of the spec', () => {
    expect(WP_ONBOARDING_OFF_MESSAGE).toBe(
      'Scans from the WordPress plugin without an account are off for now. Connect with a GenReady account.',
    );
  });

  it('reads the switch on each request', async () => {
    setSwitch('0');
    expect((await call('post', '/api/v1/wp/scans')).status).toBe(503);
    setSwitch('1');
    expect((await call('post', '/api/v1/wp/scans')).status).not.toBe(503);
  });
});

describe('a self-hosted copy', () => {
  afterEach(() => vi.unstubAllEnvs());

  it.each([
    ['post', '/api/v1/wp/accounts', 403, 'SIGNUP_CLOSED'],
    ['post', '/api/v1/wp/scans', 401, 'SIGN_IN_REQUIRED'],
    ['get', ROUTES[1][1], 401, 'SIGN_IN_REQUIRED'],
  ] as const)('refuses %s %s, also with the switch on', async (method, path, status, code) => {
    vi.stubEnv('SELF_HOSTED', '1');
    vi.stubEnv('SIGNUP_OPEN', '1');
    setSwitch('1');
    const res = await call(method, path);
    expect(res.status).toBe(status);
    expect(res.body.error.code).toBe(code);
    expect(h.startAnalysisWorker).not.toHaveBeenCalled();
  });
});
