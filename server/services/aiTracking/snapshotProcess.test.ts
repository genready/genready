import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SetupDraft } from '../../../shared/aiVisibilityTypes';

/** The decisions of snapshotProcess.ts on a mocked pool. The SQL is proven in server/tests/aiTrackingSnapshot.db.test.ts. */
const h = vi.hoisted(() => {
  const query = vi.fn();
  return {
    query,
    connect: vi.fn(async () => ({ query, release: vi.fn() })),
    createTrackingLlm: vi.fn(),
    draftSetup: vi.fn(),
    collectSetupInputs: vi.fn(),
    notifyFinished: vi.fn(),
    createRunsForDay: vi.fn(),
  };
});
vi.mock('../../db', () => ({ pool: { query: h.query, connect: h.connect }, db: {} }));
vi.mock('../usageService', () => ({
  resolveEffectivePlan: (plan?: string | null) => plan || 'free',
}));
// Only domainService imports it here, and it loads the auth module of the server.
vi.mock('../searchConsole/verification', () => ({ checkSearchConsoleOwnership: vi.fn() }));
vi.mock('./llm', async (original) => ({
  ...(await original<typeof import('./llm')>()),
  createTrackingLlm: h.createTrackingLlm,
}));
vi.mock('./setupInputs', () => ({ collectSetupInputs: h.collectSetupInputs }));
vi.mock('./snapshotEmail', () => ({ notifyFinished: h.notifyFinished }));
vi.mock('./draft', async (original) => ({
  ...(await original<typeof import('./draft')>()),
  draftSetup: h.draftSetup,
}));
vi.mock('./queue', async (original) => ({
  ...(await original<typeof import('./queue')>()),
  createRunsForDay: h.createRunsForDay,
}));

import { SetupDraftError } from './draft';
import { MAX_STARTS_PER_CALL, processSnapshots, resetSnapshotState } from './snapshotProcess';

const NOW = new Date('2026-12-15T10:00:00Z');
const minutesLater = (n: number) => new Date(NOW.getTime() + n * 60_000);
const ENV = ['AI_SNAPSHOT_DAILY_CAP', 'AI_SNAPSHOT_MONTHLY_CAP_USD', 'CLORO_MONTHLY_CAP_USD'];

interface Queued {
  user_id: string;
  domain_id: string;
  hostname: string;
  plan: string | null;
  role: string;
  host_runs: boolean;
}
interface World {
  queued?: Queued[];
  usage?: { month?: number; snapshotMonth?: number; today?: number; open?: number };
  /** The snapshot of another account on the hostname. */
  sameHost?: { user_id: string; status: string };
}
function database(w: World = {}) {
  h.query.mockImplementation(async (text: string) => {
    if (text.includes('AS month_credits')) {
      const { month = 0, snapshotMonth = 0, today = 0 } = w.usage ?? {};
      const row = {
        month_credits: month,
        snapshot_month_credits: snapshotMonth,
        snapshots_today: today,
      };
      return { rows: [row] };
    }
    if (text.includes('AS open_credits')) return { rows: [{ open_credits: w.usage?.open ?? 0 }] };
    if (text.includes('AS host_runs')) return { rows: w.queued ?? [] };
    if (text.includes('SELECT o.user_id, o.status'))
      return { rows: w.sameHost ? [w.sameHost] : [] };
    if (text.includes('FOR KEY SHARE')) return { rows: [{ plan: 'free', role: 'user' }] };
    if (text.includes("'queued' FOR UPDATE")) {
      return { rows: [{ user_id: 'u' }] };
    }
    return { rows: [], rowCount: 0 };
  });
}
const waiting = (...ids: string[]) =>
  ids.map((id) => ({
    user_id: `u-${id}`,
    domain_id: `d-${id}`,
    hostname: `${id}.com`,
    plan: 'free',
    role: 'user',
    host_runs: false,
  }));
const calls = (part: string) =>
  h.query.mock.calls.filter(([text]) => String(text).includes(part)).map(([, params]) => params);
const started = () => calls("SET status = 'running'").map((params) => params[0]);
const failed = () => calls("SET status = 'failed'").map((params) => params[0]);
const drafted = () => h.collectSetupInputs.mock.calls.map(([userId]) => userId);
const draft: SetupDraft = {
  brandNames: ['Example', 'example.com'],
  language: 'en',
  country: 'US',
  prompts: Array.from({ length: 5 }, (_, i) => ({
    text: `question ${i}`,
    searchQuery: `query ${i}`,
    group: 'topic',
    branded: false,
    source: 'site_content',
  })),
};
let errors: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  resetSnapshotState();
  for (const name of ENV) vi.stubEnv(name, '');
  for (const mock of [
    h.query,
    h.createTrackingLlm,
    h.draftSetup,
    h.collectSetupInputs,
    h.createRunsForDay,
  ]) {
    mock.mockReset();
  }
  h.createTrackingLlm.mockReturnValue({ complete: vi.fn() });
  h.draftSetup.mockResolvedValue(draft);
  h.collectSetupInputs.mockResolvedValue({
    hostname: 'example.com',
    displayName: 'A private client label',
    pages: [{ url: 'https://example.com/', excerpt: 'text' }],
    queries: [],
    topCountry: null,
  });
  h.createRunsForDay.mockResolvedValue(20);
  errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => {
  errors.mockRestore();
  vi.unstubAllEnvs();
});

describe('processSnapshots', () => {
  const failDraftOf = (id: string, error: Error) => {
    const pages = [{ url: 'https://example.com/', excerpt: 'text' }];
    h.collectSetupInputs.mockImplementation(async (userId: string) => ({
      hostname: userId,
      pages,
    }));
    h.draftSetup.mockImplementation(async (inputs: { hostname: string }) => {
      if (inputs.hostname === `u-${id}`) throw error;
      return draft;
    });
  };

  it('starts the oldest rows first, at most 2 in one call', async () => {
    database({ queued: waiting('a', 'b', 'c') });
    await processSnapshots(NOW);
    expect(MAX_STARTS_PER_CALL).toBe(2);
    expect(started()).toEqual(['u-a', 'u-b']);
    expect(drafted()).toEqual(['u-a', 'u-b']);
    expect(h.draftSetup.mock.calls.map((c) => c[2])).toEqual([5, 5]);
    expect(h.createRunsForDay.mock.calls.map((c) => c.slice(0, 3))).toEqual([
      ['d-a', '2026-12-15', 'snapshot'],
      ['d-b', '2026-12-15', 'snapshot'],
    ]);
    expect(calls('INSERT INTO ai_spend_daily')).toHaveLength(2);
  });

  it('mails the results before it writes new drafts, also without an LLM', async () => {
    database({ queued: waiting('a') });
    await processSnapshots(NOW);
    expect(h.notifyFinished).toHaveBeenCalledWith(NOW);
    expect(h.notifyFinished.mock.invocationCallOrder[0]).toBeLessThan(
      h.draftSetup.mock.invocationCallOrder[0],
    );
    h.notifyFinished.mockClear();
    h.createTrackingLlm.mockReturnValue(null);
    await processSnapshots(NOW);
    expect(h.notifyFinished).toHaveBeenCalledTimes(1);
  });

  it('processSnapshots stops at the daily cap, the monthly budget and high spend', async () => {
    const queued = waiting('a');
    // The default budget of $10 is 25,000 credits. 85% of the $100 cap is 212,500.
    for (const usage of [
      { today: 25 },
      { snapshotMonth: 24_911 },
      { snapshotMonth: 24_000, open: 911 },
      { month: 212_500 },
    ]) {
      database({ queued, usage });
      await processSnapshots(NOW);
      // A full day costs no LLM call.
      expect(h.collectSetupInputs, JSON.stringify(usage)).not.toHaveBeenCalled();
      expect(h.draftSetup).not.toHaveBeenCalled();
      // It does not load the waiting rows either, but the free reuse still runs.
      expect(calls('AS host_runs')).toEqual([]);
      expect(calls('reused_from_user_id = waiting.source_id')).toHaveLength(1);
      h.query.mockClear();
    }
    expect(started()).toEqual([]);
    expect(failed()).toEqual([]);

    database({ queued, usage: { today: 24, snapshotMonth: 24_000, open: 910, month: 212_499 } });
    await processSnapshots(NOW);
    expect(started()).toEqual(['u-a']);
  });

  it('checks the limits again in the transaction, under the spend lock', async () => {
    database({ queued: waiting('a') });
    h.draftSetup.mockImplementation(async () => {
      // Another worker starts a snapshot while the LLM works.
      database({ queued: waiting('a'), usage: { today: 25 } });
      return draft;
    });
    await processSnapshots(NOW);
    expect(started()).toEqual([]);
    expect(h.createRunsForDay).not.toHaveBeenCalled();
    const texts = h.query.mock.calls.map(([text]) => String(text));
    const lock = texts.findIndex((text) => text.includes('ai_tracking_spend'));
    expect(lock).toBeGreaterThan(texts.findIndex((text) => text.includes('FOR UPDATE')));
    expect(texts.slice(lock).some((text) => text.includes('AS month_credits'))).toBe(true);
  });

  it('a paid owner does not block the rows behind it', async () => {
    const [a, b, ...rest] = waiting('a', 'b', 'c', 'd');
    database({ queued: [{ ...a, plan: 'pro' }, { ...b, plan: 'pro' }, ...rest] });
    await processSnapshots(NOW);
    expect(started()).toEqual(['u-c', 'u-d']);
  });

  it('snapshot drafts never call Search Console and do not send the display name', async () => {
    database({ queued: waiting('a') });
    await processSnapshots(NOW);
    expect(h.collectSetupInputs.mock.calls).toEqual([['u-a', 'd-a', { useSearchConsole: false }]]);
    expect(h.draftSetup.mock.calls[0][0]).toMatchObject({ displayName: null, queries: [] });
  });

  it('an unusable draft waits 30 minutes, and the third one fails the snapshot', async () => {
    database({ queued: waiting('a', 'b', 'c') });
    failDraftOf('a', new SetupDraftError('another shape', false));
    await processSnapshots(NOW);
    expect(started()).toEqual(['u-b']);
    // The row that waits takes no place: b and c get both.
    h.collectSetupInputs.mockClear();
    await processSnapshots(minutesLater(29));
    expect(drafted()).toEqual(['u-b', 'u-c']);

    database({ queued: waiting('a') });
    h.collectSetupInputs.mockClear();
    await processSnapshots(minutesLater(30));
    expect(drafted()).toEqual(['u-a']);
    expect(failed()).toEqual([]);
    await processSnapshots(minutesLater(60));
    expect(failed()).toEqual(['u-a']);
  });

  it('a failed request ends the starts of the call and never fails the snapshot', async () => {
    database({ queued: waiting('a', 'b') });
    failDraftOf('a', new SetupDraftError('request failed: HTTP 502', true));
    await processSnapshots(NOW);
    expect(drafted()).toEqual(['u-a']);
    expect(started()).toEqual([]);
    // It waits too, so the next call tries another row.
    await processSnapshots(minutesLater(2));
    expect(started()).toEqual(['u-b']);

    database({ queued: waiting('a') });
    h.collectSetupInputs.mockClear();
    for (let i = 1; i <= 4; i++) await processSnapshots(minutesLater(30 * i));
    expect(drafted()).toHaveLength(4);
    expect(failed()).toEqual([]);
  });

  it('a site without page text is dropped without an LLM call and takes no place', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    database({ queued: waiting('a', 'b', 'c') });
    h.collectSetupInputs.mockImplementation(async (userId: string) => ({
      hostname: userId,
      pages: userId === 'u-a' ? [] : [{ url: 'https://example.com/', excerpt: 'text' }],
    }));
    await processSnapshots(NOW);
    expect(calls('DELETE FROM ai_snapshots')).toEqual([['u-a', 'd-a']]);
    expect(h.draftSetup).toHaveBeenCalledTimes(2);
    expect(started()).toEqual(['u-b', 'u-c']);
    expect(warn.mock.calls.join(' ')).toMatch(/^\[ai-tracking\].*d-a/);
    warn.mockRestore();
  });

  it('a hostname that runs now, or that was tried in this call, blocks no other row', async () => {
    const [a, b, c, d] = waiting('a', 'b', 'c', 'd');
    const queued = [{ ...a, host_runs: true }, b, { ...c, hostname: b.hostname }, d];
    database({ queued });
    await processSnapshots(NOW);
    expect(started()).toEqual(['u-b', 'u-d']);
  });

  it('looks for the hostname again before the LLM and in the start transaction', async () => {
    const sameHost = { user_id: 'u-source', status: 'running' };
    database({ queued: waiting('a'), sameHost });
    await processSnapshots(NOW);
    expect(h.draftSetup).not.toHaveBeenCalled();

    for (const status of ['running', 'done']) {
      h.query.mockClear();
      database({ queued: waiting('a') });
      h.draftSetup.mockImplementation(async () => {
        database({ queued: waiting('a'), sameHost: { ...sameHost, status } });
        return draft;
      });
      await processSnapshots(NOW);
      expect(h.draftSetup).toHaveBeenCalled();
      expect(started()).toEqual([]);
      expect(calls('reused_from_user_id = $2')).toEqual(
        status === 'done' ? [['u-a', 'u-source', NOW]] : [],
      );
    }
  });

  it('another error waits too, but never fails the snapshot', async () => {
    database({ queued: waiting('a') });
    h.createRunsForDay.mockRejectedValue(new Error('the hostname example.com'));
    for (let i = 0; i < 5; i++) await processSnapshots(minutesLater(30 * i));
    expect(drafted()).toHaveLength(5);
    await processSnapshots(minutesLater(121));
    expect(drafted()).toHaveLength(5);
    expect(failed()).toEqual([]);
    expect(errors.mock.calls.join(' ')).toContain('d-a');
    expect(errors.mock.calls.join(' ')).not.toContain('example.com');
  });

  it('without an LLM key it only ends finished snapshots and reuses results', async () => {
    h.createTrackingLlm.mockReturnValue(null);
    database({ queued: waiting('a') });
    await processSnapshots(NOW);
    expect(h.query.mock.calls.map(([, params]) => params)).toEqual([
      [NOW],
      [NOW, new Date('2026-11-15T10:00:00Z')],
    ]);
  });
});
