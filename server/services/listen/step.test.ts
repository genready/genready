import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  order: [] as string[],
  listenState: vi.fn(),
  listenPaused: vi.fn(),
  createDueJobs: vi.fn(),
  expireJobs: vi.fn(),
  triggerJobs: vi.fn(),
  pollJobs: vi.fn(),
  finishCollectedJobs: vi.fn(),
  maybeSendListenAlert: vi.fn(),
  listenUsedUsd: vi.fn(),
  listenLevel: vi.fn(),
  createTrackingLlm: vi.fn(),
  release: vi.fn(),
}));
vi.mock('../../db', () => ({
  pool: { connect: async () => ({ release: h.release }) },
}));
vi.mock('./config', () => ({
  listenState: h.listenState,
  listenLimits: () => ({ capUsd: 50 }),
}));
vi.mock('./pause', () => ({ listenPaused: h.listenPaused }));
vi.mock('./jobs', () => ({ createDueJobs: h.createDueJobs, expireJobs: h.expireJobs }));
vi.mock('./collect', () => ({ triggerJobs: h.triggerJobs, pollJobs: h.pollJobs }));
vi.mock('./comments', () => ({ finishCollectedJobs: h.finishCollectedJobs }));
vi.mock('./spend', () => ({
  maybeSendListenAlert: h.maybeSendListenAlert,
  listenUsedUsd: h.listenUsedUsd,
  listenLevel: h.listenLevel,
}));
vi.mock('../aiTracking/llm', () => ({ createTrackingLlm: h.createTrackingLlm }));
vi.mock('./brightdata', () => ({ createBrightData: () => ({ fake: 'bd' }) }));

import { runListenSteps } from './step';

const NOW = new Date('2026-12-18T10:00:00Z');
const BD = { fake: 'bd' } as never;

function record(name: keyof typeof h) {
  (h[name] as ReturnType<typeof vi.fn>).mockImplementation(async () => {
    h.order.push(name);
    return 0;
  });
}

beforeEach(() => {
  h.order.length = 0;
  for (const fn of Object.values(h)) if (typeof fn === 'function') (fn as any).mockReset?.();
  h.listenState.mockReturnValue('enabled');
  h.listenPaused.mockReturnValue(false);
  h.createTrackingLlm.mockReturnValue(null);
  h.listenUsedUsd.mockResolvedValue(10);
  h.listenLevel.mockReturnValue('ok');
  for (const n of [
    'createDueJobs',
    'triggerJobs',
    'pollJobs',
    'finishCollectedJobs',
    'expireJobs',
    'maybeSendListenAlert',
  ] as const) {
    record(n);
  }
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => vi.restoreAllMocks());

describe('runListenSteps', () => {
  it('does nothing when Listen is not enabled', async () => {
    h.listenState.mockReturnValue('disabled');
    await runListenSteps(NOW, { bd: BD });
    expect(h.order).toEqual([]);
  });

  it('does nothing while Listen is paused', async () => {
    h.listenPaused.mockReturnValue(true);
    await runListenSteps(NOW, { bd: BD });
    expect(h.order).toEqual([]);
    expect(h.listenPaused).toHaveBeenCalledWith(NOW);
  });

  it('runs the 5 steps in order, then the alert with the current level', async () => {
    h.listenLevel.mockReturnValue('high');
    await runListenSteps(NOW, { bd: BD, llm: null });
    expect(h.order).toEqual([
      'createDueJobs',
      'triggerJobs',
      'pollJobs',
      'finishCollectedJobs',
      'expireJobs',
      'maybeSendListenAlert',
    ]);
    expect(h.createDueJobs).toHaveBeenCalledWith(NOW, null);
    expect(h.triggerJobs).toHaveBeenCalledWith(BD, NOW);
    expect(h.pollJobs).toHaveBeenCalledWith(BD, NOW);
    expect(h.finishCollectedJobs).toHaveBeenCalledWith(BD, null, NOW);
    expect(h.expireJobs).toHaveBeenCalledWith(NOW);
    expect(h.maybeSendListenAlert).toHaveBeenCalledWith('high', NOW);
  });

  it('a throwing step does not stop the next ones, and logs a label without the message', async () => {
    h.triggerJobs.mockRejectedValue(new Error('SECRET body'));
    await runListenSteps(NOW, { bd: BD, llm: null });
    expect(h.order).toEqual([
      'createDueJobs',
      'pollJobs',
      'finishCollectedJobs',
      'expireJobs',
      'maybeSendListenAlert',
    ]);
    const logged = (console.error as ReturnType<typeof vi.fn>).mock.calls.flat().join(' ');
    expect(logged).toContain('[listen]');
    expect(logged).not.toContain('SECRET');
  });

  it('skips the alert when the spend cannot be read', async () => {
    h.listenUsedUsd.mockRejectedValue(new Error('bad sum'));
    await runListenSteps(NOW, { bd: BD, llm: null });
    expect(h.maybeSendListenAlert).not.toHaveBeenCalled();
    expect(h.order).toContain('expireJobs');
  });

  it('releases the db client that reads the spend', async () => {
    await runListenSteps(NOW, { bd: BD, llm: null });
    expect(h.release).toHaveBeenCalledTimes(1);
  });
});
