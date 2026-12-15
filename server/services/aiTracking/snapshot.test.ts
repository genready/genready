import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SetupDraft } from '../../../shared/aiVisibilityTypes';

/** The decisions of snapshot.ts on a mocked pool. The SQL is proven in server/tests/aiTrackingSnapshot.db.test.ts. */
const h = vi.hoisted(() => {
  const query = vi.fn();
  return {
    query,
    connect: vi.fn(async () => ({ query, release: vi.fn() })),
    createTrackingLlm: vi.fn(),
    draftSetup: vi.fn(),
    collectSetupInputs: vi.fn(),
    createRunsForDay: vi.fn(),
  };
});
vi.mock('../../db', () => ({ pool: { query: h.query, connect: h.connect }, db: {} }));
vi.mock('../usageService', () => ({
  resolveEffectivePlan: (plan?: string | null) => plan || 'free',
}));
// Only domainService imports it here, and it loads the auth module of the server.
vi.mock('../searchConsole/verification', () => ({ checkSearchConsoleOwnership: vi.fn() }));
vi.mock('./llm', () => ({ createTrackingLlm: h.createTrackingLlm }));
vi.mock('./setupInputs', () => ({ collectSetupInputs: h.collectSetupInputs }));
vi.mock('./draft', () => {
  class SetupDraftError extends Error {
    override name = 'SetupDraftError';
  }
  return { draftSetup: h.draftSetup, SetupDraftError };
});
vi.mock('./queue', async (original) => ({
  ...(await original<typeof import('./queue')>()),
  createRunsForDay: h.createRunsForDay,
}));

import { SetupDraftError } from './draft';
import {
  getSnapshotView,
  MAX_STARTS_PER_CALL,
  processSnapshots,
  requestSnapshot,
  resetSnapshotState,
} from './snapshot';

const NOW = new Date('2026-12-15T10:00:00Z');
const minutesLater = (n: number) => new Date(NOW.getTime() + n * 60_000);
const ENV = ['AI_SNAPSHOT_DAILY_CAP', 'AI_SNAPSHOT_MONTHLY_CAP_USD', 'CLORO_MONTHLY_CAP_USD'];

interface World {
  /** The joined row of the domain, its owner and the snapshot. Null: not a live domain of the user. */
  state?: Record<string, unknown> | null;
  reports?: string[];
  /** What the insert of a snapshot returns. Null: another request was first. */
  inserted?: string | null;
  requeued?: boolean;
  queued?: { user_id: string; domain_id: string; plan: string | null; role: string }[];
  usage?: { month?: number; snapshotMonth?: number; today?: number; open?: number };
  counts?: unknown[];
  prompts?: string[];
}
function database(w: World = {}) {
  const state = {
    hostname: 'example.com',
    plan: 'free',
    role: 'user',
    status: null,
    snapshot_hostname: null,
    runs_domain_id: null,
    abandoned: false,
    ...w.state,
  };
  h.query.mockImplementation(async (text: string) => {
    if (text.includes('AS runs_domain_id')) return { rows: w.state === null ? [] : [state] };
    if (text.includes('FROM analysis_reports'))
      return { rows: (w.reports ?? []).map((url) => ({ url })) };
    if (text.includes('INSERT INTO ai_snapshots')) {
      return { rows: w.inserted ? [{ status: w.inserted }] : [] };
    }
    if (text.includes("SET status = 'queued'")) return { rowCount: w.requeued ? 1 : 0, rows: [] };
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
    if (text.includes('ORDER BY s.requested_at')) return { rows: w.queued ?? [] };
    if (text.includes('FOR KEY SHARE')) return { rows: [{ plan: 'free', role: 'user' }] };
    if (text.includes('FOR UPDATE')) return { rows: [{ user_id: 'u' }] };
    if (text.includes('GROUP BY engine')) return { rows: w.counts ?? [] };
    if (text.includes('SELECT text FROM ai_tracking_prompts')) {
      return { rows: (w.prompts ?? []).map((value) => ({ text: value })) };
    }
    return { rows: [], rowCount: 0 };
  });
}
const waiting = (...ids: string[]) =>
  ids.map((id) => ({ user_id: `u-${id}`, domain_id: `d-${id}`, plan: 'free', role: 'user' }));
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
    pages: [],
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

describe('requestSnapshot', () => {
  const request = () => requestSnapshot('u1', 'd1', NOW);

  it('a free owner with a complete page report on the hostname is queued', async () => {
    database({ reports: ['https://www.Example.com/pricing'], inserted: 'queued' });
    expect(await request()).toBe('queued');
    expect(calls('INSERT INTO ai_snapshots')).toEqual([
      ['u1', 'd1', 'example.com', NOW, new Date('2026-11-15T10:00:00Z')],
    ]);
  });

  it('a paid owner is not eligible', async () => {
    database({ state: { plan: 'pro' }, reports: ['https://example.com/'], inserted: 'queued' });
    expect(await request()).toBe('not_eligible');
    expect(calls('INSERT')).toEqual([]);
  });

  it('a domain that is archived or of another user is not eligible', async () => {
    database({ state: null, reports: ['https://example.com/'], inserted: 'queued' });
    expect(await request()).toBe('not_eligible');
    expect(h.query).toHaveBeenCalledTimes(1);
  });

  it('a free owner with no complete page report on the hostname is not eligible', async () => {
    const others = ['https://example.com.evil.net/', 'https://blog.example.com/', 'not a url'];
    for (const reports of [[], others]) {
      database({ reports, inserted: 'queued' });
      expect(await request()).toBe('not_eligible');
    }
    expect(calls('INSERT')).toEqual([]);
  });

  it('a second request from the same account returns the existing status', async () => {
    for (const status of ['queued', 'running', 'done', 'failed']) {
      h.query.mockClear();
      database({ state: { status, snapshot_hostname: 'example.com', runs_domain_id: 'd1' } });
      expect(await request()).toBe(status);
      // The dashboard repeats this call: one query and no write.
      expect(h.query).toHaveBeenCalledTimes(1);
    }
  });

  it('the only snapshot of the account on another hostname makes this domain not eligible', async () => {
    const state = { status: 'done', snapshot_hostname: 'other.com', runs_domain_id: 'd0' };
    database({ state, reports: ['https://example.com/'], inserted: 'queued' });
    expect(await request()).toBe('not_eligible');
    expect(calls('INSERT')).toEqual([]);
  });

  it('a recent done snapshot of the same hostname is reused', async () => {
    database({ reports: ['https://example.com/'], inserted: 'done' });
    expect(await request()).toBe('done');
  });

  it('a reused snapshot whose source is gone goes back to the queue', async () => {
    const state = { status: 'done', snapshot_hostname: 'example.com', runs_domain_id: null };
    database({ state, requeued: true });
    expect(await request()).toBe('queued');
    expect(calls("SET status = 'queued'")).toEqual([['u1']]);
  });

  it('of 2 requests at the same time, the second one reads the row of the first', async () => {
    database({ reports: ['https://example.com/'], inserted: null });
    const answer = h.query.getMockImplementation()!;
    let reads = 0;
    h.query.mockImplementation(async (text: string) => {
      const result = await answer(text);
      if (!text.includes('AS runs_domain_id') || ++reads === 1) return result;
      return {
        rows: [{ ...result.rows[0], status: 'queued', snapshot_hostname: 'example.com' }],
      };
    });
    expect(await request()).toBe('queued');
    expect(reads).toBe(2);
  });
});

describe('processSnapshots', () => {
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

  it('a draft error waits 30 minutes, and the third one fails the snapshot', async () => {
    database({ queued: waiting('a', 'b', 'c') });
    h.collectSetupInputs.mockImplementation(async (userId: string) => ({ hostname: userId }));
    h.draftSetup.mockImplementation(async (inputs: { hostname: string }) => {
      if (inputs.hostname === 'u-a') throw new SetupDraftError('request failed: HTTP 502');
      return draft;
    });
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

  it('without an LLM key it only ends finished snapshots', async () => {
    h.createTrackingLlm.mockReturnValue(null);
    database({ queued: waiting('a') });
    await processSnapshots(NOW);
    expect(h.query).toHaveBeenCalledTimes(1);
    expect(h.query.mock.calls[0][1]).toEqual([NOW]);
  });
});

describe('getSnapshotView', () => {
  const view = () => getSnapshotView('u1', 'd1');
  const zero = { answers: 0, mentioned: 0 };

  it('counts the answers of each engine and lists the prompts', async () => {
    database({
      state: { status: 'done', snapshot_hostname: 'example.com', runs_domain_id: 'd-source' },
      counts: [
        { engine: 'gemini', answers: 4, mentioned: 1 },
        { engine: 'chatgpt', answers: 5, mentioned: 2 },
      ],
      prompts: ['one', 'two'],
    });
    expect(await view()).toEqual({
      status: 'done',
      answers: 9,
      mentioned: 3,
      engines: [
        { engine: 'chatgpt', answers: 5, mentioned: 2 },
        { engine: 'aioverview', ...zero },
        { engine: 'aimode', ...zero },
        { engine: 'gemini', answers: 4, mentioned: 1 },
      ],
      prompts: ['one', 'two'],
    });
    expect(calls('GROUP BY engine')).toEqual([['d-source']]);
  });

  it('is not_eligible for a foreign domain, without a snapshot and for another hostname', async () => {
    for (const state of [
      null,
      {},
      { status: 'done', snapshot_hostname: 'other.com', runs_domain_id: 'd0' },
    ]) {
      database({ state });
      expect(await view()).toMatchObject({ status: 'not_eligible', ...zero, prompts: [] });
    }
  });

  it('shows a reused snapshot without its source as queued, which the next request makes true', async () => {
    database({ state: { status: 'done', snapshot_hostname: 'example.com' } });
    expect(await view()).toMatchObject({ status: 'queued', ...zero, prompts: [] });
    expect(h.query).toHaveBeenCalledTimes(1);
  });
});
