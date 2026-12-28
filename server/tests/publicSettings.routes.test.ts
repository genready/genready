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

const CLOUD = { selfHosted: false, signupOpen: true };

// The machine that runs the tests can have its own values.
beforeEach(() => {
  mockExecute.mockClear();
  const names = ['SELF_HOSTED', 'SIGNUP_OPEN', 'GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET'];
  names.push('RESEND_API_KEY', 'MAIL_FROM', 'SITESHOT_API_KEY');
  for (const name of names) vi.stubEnv(name, undefined);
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
    const { upgradeNudgeEnabled: _, ...rest } = (
      await request(makeApp()).get('/api/public-settings')
    ).body;
    return rest;
  };

  it('in the cloud keeps sign-up open and has no field of a self-hosted copy', async () => {
    expect(await settings({ SIGNUP_OPEN: '0' })).toEqual({ selfHosted: false, signupOpen: true });
    expect(mockExecute).not.toHaveBeenCalled();
  });

  // The browser reads it from a tag in each page (shared/selfHost.ts).
  it('does not give the site key of the CAPTCHA', async () => {
    const both = { VITE_TURNSTILE_SITE_KEY: 'site-key', TURNSTILE_SECRET_KEY: 'secret-key' };
    expect(JSON.stringify(await settings(both))).not.toMatch(/site-key|secret-key/);
    expect(JSON.stringify(await settings({ ...both, SELF_HOSTED: '1' }))).not.toMatch(
      /site-key|secret-key/,
    );
  });

  it('in a self-hosted copy closes sign-up by default', async () => {
    expect(await settings({ SELF_HOSTED: '1' })).toEqual({
      selfHosted: true,
      firstAccount: false,
      signupOpen: false,
      googleSignIn: false,
      emailConfigured: false,
      screenshotsConfigured: false,
    });
    expect(mockExecute).toHaveBeenCalledTimes(1);
  });

  it.each([
    [{ RESEND_API_KEY: 'key', MAIL_FROM: 'app@example.com' }, true],
    [{ RESEND_API_KEY: 'key' }, false],
    [{ MAIL_FROM: 'app@example.com' }, false],
  ])('in a self-hosted copy with %j says emailConfigured: %j', async (env, emailConfigured) => {
    const answer = await settings({ SELF_HOSTED: '1', ...env });
    expect(answer).toMatchObject({ emailConfigured });
    expect(await settings({ SELF_HOSTED: '0', ...env })).not.toHaveProperty('emailConfigured');
  });

  it('says if a self-hosted copy has a screenshot service, but not its key', async () => {
    const key = { SITESHOT_API_KEY: 'shot-key' };
    const answer = await settings({ SELF_HOSTED: '1', ...key });
    expect(answer).toMatchObject({ screenshotsConfigured: true });
    expect(JSON.stringify(answer)).not.toContain('shot-key');
    expect(await settings({ SELF_HOSTED: '0', ...key })).not.toHaveProperty(
      'screenshotsConfigured',
    );
  });

  it('in a self-hosted copy without an account sign-up is open', async () => {
    mockExecute.mockResolvedValueOnce({ rows: [{ found: false }] });
    expect(await settings({ SELF_HOSTED: '1' })).toMatchObject({
      firstAccount: true,
      signupOpen: true,
    });
  });

  it('in a self-hosted copy SIGNUP_OPEN=1 opens sign-up, and it is not the first account', async () => {
    expect(await settings({ SELF_HOSTED: '1', SIGNUP_OPEN: '1' })).toMatchObject({
      firstAccount: false,
      signupOpen: true,
    });
  });

  // The page then says that the server did not answer, not that sign-up is closed.
  it.each([
    ['', null],
    ['1', true],
  ])(
    'when the database does not answer, SIGNUP_OPEN=%j gives signupOpen: %j',
    async (open, signupOpen) => {
      const error = vi.spyOn(console, 'error').mockImplementation(() => {});
      mockExecute.mockRejectedValueOnce(new Error('connect postgres://u:secret@db'));
      expect(await settings({ SELF_HOSTED: '1', SIGNUP_OPEN: open })).toMatchObject({
        firstAccount: false,
        signupOpen,
      });
      expect(JSON.stringify(error.mock.calls)).not.toContain('secret');
    },
  );

  it('in a self-hosted copy offers Google only with both of its keys', async () => {
    const google = { SELF_HOSTED: '1', GOOGLE_CLIENT_ID: 'id' };
    expect(await settings(google)).toMatchObject({ googleSignIn: false });
    expect(await settings({ ...google, GOOGLE_CLIENT_SECRET: 'secret' })).toMatchObject({
      googleSignIn: true,
    });
  });
});
