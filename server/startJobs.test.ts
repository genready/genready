import fs from 'fs';
import path from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const calls = vi.hoisted(() => [] as string[]);
const job = vi.hoisted(() => (name: string) => () => void calls.push(name));

vi.mock('./storage', () => ({ storage: {} }));
vi.mock('./services/ai/defaultPrompts', () => ({
  ensureDefaultPrompts: async () => {
    calls.push('ensureDefaultPrompts');
    return [];
  },
}));
vi.mock('./workers/analysisWorker', () => ({
  cleanupStaleReports: async () => void calls.push('cleanupStaleReports'),
  startQueuedAnalyses: async () => void calls.push('startQueuedAnalyses'),
}));
vi.mock('./cleanup', () => ({ startCleanupScheduler: job('startCleanupScheduler') }));
vi.mock('./jobs/verificationRecheck', () => ({
  startVerificationRecheckSchedule: job('startVerificationRecheckSchedule'),
}));
vi.mock('./jobs/unclaimedAccountCleanup', () => ({
  startUnclaimedAccountCleanupSchedule: job('startUnclaimedAccountCleanupSchedule'),
}));
vi.mock('./jobs/weeklySummary', () => ({
  startWeeklySummarySchedule: job('startWeeklySummarySchedule'),
}));
vi.mock('./jobs/scheduledScans', () => ({ startScheduledScansJob: job('startScheduledScansJob') }));
vi.mock('./jobs/searchConsoleSync', () => ({
  startSearchConsoleSyncJob: job('startSearchConsoleSyncJob'),
}));
vi.mock('./jobs/cloudflareSync', () => ({ startCloudflareSyncJob: job('startCloudflareSyncJob') }));
vi.mock('./jobs/aiTracking', () => ({ startAiTrackingJob: job('startAiTrackingJob') }));
vi.mock('./jobs/resumeInterruptedAnalyses', () => ({
  startResumeInterruptedAnalyses: job('startResumeInterruptedAnalyses'),
}));
vi.mock('./services/webhookService', () => ({ startRetryProcessor: job('startRetryProcessor') }));

import { startJobs } from './startJobs';

const ALL = [
  'ensureDefaultPrompts',
  'cleanupStaleReports',
  'startQueuedAnalyses',
  'startCleanupScheduler',
  'startVerificationRecheckSchedule',
  'startUnclaimedAccountCleanupSchedule',
  'startWeeklySummarySchedule',
  'startScheduledScansJob',
  'startSearchConsoleSyncJob',
  'startCloudflareSyncJob',
  'startAiTrackingJob',
  'startResumeInterruptedAnalyses',
  'startRetryProcessor',
];
const read = (file: string) => fs.readFileSync(path.resolve(import.meta.dirname, file), 'utf8');

beforeEach(() => {
  calls.length = 0;
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
});
afterEach(() => vi.unstubAllEnvs());

describe('the jobs of a server start', () => {
  it.each([
    ['production', undefined],
    ['production', ''],
    ['production', '0'],
    ['development', undefined],
  ])('all run in a normal start (NODE_ENV=%s, PRERENDER_SERVER=%s)', async (mode, prerender) => {
    vi.stubEnv('NODE_ENV', mode);
    vi.stubEnv('PRERENDER_SERVER', prerender);
    await startJobs(true);
    expect(calls).toEqual(ALL);
  });

  it('leave the prompts alone when the database does not answer, as before', async () => {
    vi.stubEnv('PRERENDER_SERVER', undefined);
    await startJobs(false);
    expect(calls).toEqual(ALL.slice(1));
  });

  it('send no summary of the week from a self-hosted copy', async () => {
    vi.stubEnv('SELF_HOSTED', '1');
    await startJobs(true);
    expect(calls).toEqual(ALL.filter((name) => name !== 'startWeeklySummarySchedule'));
  });

  // It uses the same database as the live server, which runs these jobs already.
  it('never run in the server that the build starts for its pages', async () => {
    vi.stubEnv('PRERENDER_SERVER', '1');
    await startJobs(true);
    expect(calls).toEqual([]);
  });
});

describe('the files around it', () => {
  it('scripts/prerender.cjs starts its server without the jobs', () => {
    expect(read('../scripts/prerender.cjs')).toMatch(/env: \{[^}]*PRERENDER_SERVER: '1'/);
  });

  it('server/index.ts starts every job through startJobs', () => {
    const index = read('index.ts');
    expect(index).toContain('await startJobs(hasDatabase)');
    for (const name of ALL) expect(index).not.toContain(name);
    expect(index).not.toMatch(/import\('\.\/(jobs|cleanup)/);
  });
});
