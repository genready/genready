import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The switches of AI tracking with the real config and the real services: when
 * the job is off, it uses neither the database nor the network.
 */
const h = vi.hoisted(() => ({ touched: vi.fn() }));
vi.mock('../db', () => {
  const trap = new Proxy(
    {},
    {
      get() {
        h.touched();
        throw new Error('the database must not be used while AI tracking is off');
      },
    },
  );
  return { db: trap, pool: trap };
});

import { resetAiTrackingJobState, startAiTrackingJob, TICK_MS, tickAiTracking } from './aiTracking';

const KEYS = ['CLORO_API_KEY', 'AI_TRACKING_ENABLED', 'AI_TRACKING_WORKER'] as const;
const fetchMock = vi.fn();
let saved: (string | undefined)[];
let warn: ReturnType<typeof vi.spyOn>;
let error: ReturnType<typeof vi.spyOn>;

function setEnv(env: Partial<Record<(typeof KEYS)[number], string>>) {
  for (const key of KEYS) {
    if (env[key] === undefined) delete process.env[key];
    else process.env[key] = env[key];
  }
}

beforeEach(() => {
  saved = KEYS.map((key) => process.env[key]);
  vi.useFakeTimers();
  vi.stubGlobal('fetch', fetchMock);
  resetAiTrackingJobState();
  h.touched.mockReset();
  fetchMock.mockReset();
  warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  warn.mockRestore();
  error.mockRestore();
  setEnv(Object.fromEntries(KEYS.map((key, i) => [key, saved[i]])));
});

describe('AI tracking kill switch', () => {
  it.each([
    ['AI_TRACKING_ENABLED unset', { CLORO_API_KEY: 'k' }],
    ['AI_TRACKING_ENABLED=0', { CLORO_API_KEY: 'k', AI_TRACKING_ENABLED: '0' }],
    ['no API key', { AI_TRACKING_ENABLED: '1' }],
    [
      'AI_TRACKING_WORKER=off',
      { CLORO_API_KEY: 'k', AI_TRACKING_ENABLED: '1', AI_TRACKING_WORKER: 'off' },
    ],
  ])(
    'with AI_TRACKING_ENABLED off, or AI_TRACKING_WORKER=off, the job touches nothing: %s',
    async (_name, env) => {
      setEnv(env);
      startAiTrackingJob();
      expect(vi.getTimerCount()).toBe(0);
      await vi.advanceTimersByTimeAsync(2 * TICK_MS);
      expect(h.touched).not.toHaveBeenCalled();
      expect(fetchMock).not.toHaveBeenCalled();
      expect(warn).not.toHaveBeenCalled();
    },
  );

  it('a direct tick does nothing while tracking is off', async () => {
    setEnv({ CLORO_API_KEY: 'k' });
    await tickAiTracking();
    expect(h.touched).not.toHaveBeenCalled();
  });

  it('switched on, it runs at once and every 2 minutes, and a broken database does not stop it', async () => {
    setEnv({ CLORO_API_KEY: 'k', AI_TRACKING_ENABLED: '1' });
    startAiTrackingJob();
    expect(warn.mock.calls).toEqual([['[ai-tracking] job started']]);
    await vi.advanceTimersByTimeAsync(0);
    const first = h.touched.mock.calls.length;
    expect(first).toBeGreaterThan(0);
    await vi.advanceTimersByTimeAsync(TICK_MS);
    expect(h.touched.mock.calls.length).toBeGreaterThan(first);
    expect(fetchMock).not.toHaveBeenCalled();
    vi.clearAllTimers();
  });
});
