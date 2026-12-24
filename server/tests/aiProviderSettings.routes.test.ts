import { describe, it, expect, vi, beforeEach } from 'vitest';
import express from 'express';
import request from 'supertest';

const h = vi.hoisted(() => ({
  setProviderConfig: vi.fn(),
  analyzeContent: vi.fn(),
  upsertAppSetting: vi.fn(async () => ({})),
}));
vi.mock('../storage', () => ({ storage: { upsertAppSetting: h.upsertAppSetting } }));
vi.mock('../services/ai', () => ({
  aiService: {
    getAvailableProviders: () => [{ type: 'groq', name: 'Groq', configured: false }],
    getProviderConfig: () => null,
    getCurrentProviderName: () => null,
    hasRealAIProvider: () => false,
    setProviderConfig: h.setProviderConfig,
    analyzeContent: h.analyzeContent,
  },
}));
vi.mock('../auth', () => {
  const pass = (_req: unknown, _res: unknown, next: () => void) => next();
  return { authenticateToken: pass, requireAdmin: pass };
});

import settingsRouter from '../routes/settings';

const app = express().use(express.json()).use(settingsRouter);

describe('AI provider settings without a key', () => {
  beforeEach(() => vi.clearAllMocks());

  it('answers with no current provider', async () => {
    const res = await request(app).get('/api/ai/providers');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      current: null,
      currentProviderName: null,
      hasRealProvider: false,
    });
  });

  it('offers only Claude models that are active and accept the request', async () => {
    const res = await request(app).get('/api/ai/models/anthropic');
    expect(res.body.models).toEqual(['claude-haiku-5-5', 'claude-sonnet-5', 'claude-opus-4-8']);
  });

  it('does not offer the retired Groq model', async () => {
    const res = await request(app).get('/api/ai/models/groq');
    expect(res.body.models).toContain('openai/gpt-oss-20b');
    expect(res.body.models).not.toContain('llama-3.3-70b-versatile');
  });

  it('refuses the mock and stores nothing', async () => {
    const res = await request(app).post('/api/ai/providers/config').send({ provider: 'mock' });
    expect(res.status).toBe(400);
    expect(h.setProviderConfig).not.toHaveBeenCalled();
    expect(h.upsertAppSetting).not.toHaveBeenCalled();
  });

  it('says why the provider test failed', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    h.analyzeContent.mockRejectedValue(Object.assign(new Error('x'), { status: 401 }));
    const res = await request(app).post('/api/ai/test').send({ text: 'hello' });
    expect(res.status).toBe(500);
    expect(res.body).toMatchObject({ message: 'AI provider test failed', reason: 'key_refused' });
  });
});
