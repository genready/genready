import { describe, it, expect, vi, beforeEach } from 'vitest';
import express from 'express';
import request from 'supertest';

const { mockGetAppSetting } = vi.hoisted(() => ({ mockGetAppSetting: vi.fn() }));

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

describe('GET /api/public-settings', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    delete process.env.UPGRADE_NUDGE_ENABLED;
  });

  it('returns true by default when unset', async () => {
    mockGetAppSetting.mockResolvedValue(undefined);
    const res = await request(makeApp()).get('/api/public-settings');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ upgradeNudgeEnabled: true });
  });

  it('honors a stored "false" value over the default', async () => {
    mockGetAppSetting.mockResolvedValue({ id: 'upgrade_nudge_enabled', value: 'false' });
    const res = await request(makeApp()).get('/api/public-settings');
    expect(res.body).toEqual({ upgradeNudgeEnabled: false });
  });

  it('defaults to false when env var is exactly "false" and nothing stored', async () => {
    process.env.UPGRADE_NUDGE_ENABLED = 'false';
    mockGetAppSetting.mockResolvedValue(undefined);
    const res = await request(makeApp()).get('/api/public-settings');
    expect(res.body).toEqual({ upgradeNudgeEnabled: false });
  });
});
