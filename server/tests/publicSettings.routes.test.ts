import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import express from 'express';
import request from 'supertest';

const { mockGetAppSetting, mockExecute } = vi.hoisted(() => ({
  mockGetAppSetting: vi.fn(),
  mockExecute: vi.fn(async () => ({ rows: [{ found: true }] })),
}));

vi.mock('../db', () => ({ db: { execute: mockExecute } }));

vi.mock('../storage', () => ({
  storage: { getAppSetting: mockGetAppSetting },
}));

// The settings router also imports the AI service and auth; stub them so import is cheap.
vi.mock('../services/ai', () => ({
  aiService: {
    getAvailableProviders: vi.fn(() => []),
    getProviderConfig: vi.fn(() => ({})),
    getCurrentProviderName: vi.fn(() => 'mock'),
    hasRealAIProvider: vi.fn(() => false),
  },
}));
vi.mock('../auth', () => ({
  authenticateToken: (_req: any, _res: any, next: any) => next(),
  requireAdmin: (_req: any, _res: any, next: any) => next(),
}));

import settingsRouter from '../routes/settings';

function makeApp() {
  const app = express();
  app.use(express.json());
  app.use(settingsRouter);
  return app;
}

const CLOUD = { selfHosted: false, signupOpen: true, turnstileSiteKey: null };

// The machine that runs the tests can have its own values.
beforeEach(() => {
  for (const name of [
    'SELF_HOSTED',
    'SIGNUP_OPEN',
    'VITE_TURNSTILE_SITE_KEY',
    'TURNSTILE_SECRET_KEY',
  ]) {
    vi.stubEnv(name, undefined);
  }
});
afterEach(() => vi.unstubAllEnvs());

describe('GET /api/public-settings', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    delete process.env.UPGRADE_NUDGE_ENABLED;
  });

  it('returns true by default when unset', async () => {
    mockGetAppSetting.mockResolvedValue(undefined);
    const res = await request(makeApp()).get('/api/public-settings');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ upgradeNudgeEnabled: true, ...CLOUD });
  });

  it('honors a stored "false" value over the default', async () => {
    mockGetAppSetting.mockResolvedValue({ id: 'upgrade_nudge_enabled', value: 'false' });
    const res = await request(makeApp()).get('/api/public-settings');
    expect(res.body).toEqual({ upgradeNudgeEnabled: false, ...CLOUD });
  });

  it('defaults to false when env var is exactly "false" and nothing stored', async () => {
    process.env.UPGRADE_NUDGE_ENABLED = 'false';
    mockGetAppSetting.mockResolvedValue(undefined);
    const res = await request(makeApp()).get('/api/public-settings');
    expect(res.body).toEqual({ upgradeNudgeEnabled: false, ...CLOUD });
  });
});

describe('GET /api/public-settings: the mode and the sign-up form', () => {
  const settings = async (env: Record<string, string>) => {
    for (const [name, value] of Object.entries(env)) vi.stubEnv(name, value);
    mockGetAppSetting.mockResolvedValue(undefined);
    const { selfHosted, signupOpen, turnstileSiteKey } = (
      await request(makeApp()).get('/api/public-settings')
    ).body;
    return { selfHosted, signupOpen, turnstileSiteKey };
  };

  it('in the cloud gives the site key of the build, and sign-up stays open', async () => {
    // Without the secret too: then the server refuses, as before, and the form shows the CAPTCHA.
    expect(await settings({ VITE_TURNSTILE_SITE_KEY: 'site-key', SIGNUP_OPEN: '0' })).toEqual({
      selfHosted: false,
      signupOpen: true,
      turnstileSiteKey: 'site-key',
    });
  });

  it('in a self-hosted copy closes sign-up and has no CAPTCHA by default', async () => {
    expect(await settings({ SELF_HOSTED: '1' })).toEqual({
      selfHosted: true,
      signupOpen: false,
      turnstileSiteKey: null,
    });
  });

  it('in a self-hosted copy without an account sign-up is open', async () => {
    mockExecute.mockResolvedValueOnce({ rows: [{ found: false }] });
    expect(await settings({ SELF_HOSTED: '1' })).toMatchObject({ signupOpen: true });
  });

  it('in a self-hosted copy SIGNUP_OPEN=1 opens sign-up', async () => {
    expect(await settings({ SELF_HOSTED: '1', SIGNUP_OPEN: '1' })).toMatchObject({
      signupOpen: true,
    });
  });

  it.each([
    [{ VITE_TURNSTILE_SITE_KEY: 'site-key' }, null],
    [{ TURNSTILE_SECRET_KEY: 'secret-key' }, null],
    [{ VITE_TURNSTILE_SITE_KEY: 'site-key', TURNSTILE_SECRET_KEY: ' ' }, null],
    [{ VITE_TURNSTILE_SITE_KEY: 'site-key', TURNSTILE_SECRET_KEY: 'secret-key' }, 'site-key'],
  ])('in a self-hosted copy the CAPTCHA needs both keys: %j', async (env, siteKey) => {
    const result = await settings({ SELF_HOSTED: '1', ...env });
    expect(result.turnstileSiteKey).toBe(siteKey);
    expect(JSON.stringify(result)).not.toContain('secret-key');
  });
});
