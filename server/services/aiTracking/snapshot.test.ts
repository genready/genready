import { beforeEach, describe, expect, it, vi } from 'vitest';

/** The decisions of snapshot.ts on a mocked pool. The SQL is proven in server/tests/aiTrackingSnapshot.db.test.ts. */
const h = vi.hoisted(() => ({ query: vi.fn() }));
vi.mock('../../db', () => ({ pool: { query: h.query }, db: {} }));
vi.mock('../usageService', () => ({
  resolveEffectivePlan: (plan?: string | null) => plan || 'free',
}));
// Only domainService imports it here, and it loads the auth module of the server.
vi.mock('../searchConsole/verification', () => ({ checkSearchConsoleOwnership: vi.fn() }));

import { getSnapshotView, requestSnapshot } from './snapshot';

const NOW = new Date('2026-12-15T10:00:00Z');

interface World {
  /** The joined row of the domain, its owner and the snapshot. Null: not a live domain of the user. */
  state?: Record<string, unknown> | null;
  reports?: string[];
  /** The report of the request, when the account can use it. */
  oneReport?: string;
  /** What the insert of a snapshot returns. Null: another request was first. */
  inserted?: string | null;
  requeued?: boolean;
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
    if (text.includes('FROM analysis_reports WHERE id ='))
      return { rows: w.oneReport ? [{ url: w.oneReport }] : [] };
    if (text.includes('FROM analysis_reports'))
      return { rows: (w.reports ?? []).map((url) => ({ url })) };
    if (text.includes('INSERT INTO ai_snapshots')) {
      return { rows: w.inserted ? [{ status: w.inserted }] : [] };
    }
    if (text.includes("SET status = 'queued'")) return { rowCount: w.requeued ? 1 : 0, rows: [] };
    if (text.includes('GROUP BY engine')) return { rows: w.counts ?? [] };
    if (text.includes('SELECT text FROM ai_tracking_prompts')) {
      return { rows: (w.prompts ?? []).map((value) => ({ text: value })) };
    }
    return { rows: [], rowCount: 0 };
  });
}
const calls = (part: string) =>
  h.query.mock.calls.filter(([text]) => String(text).includes(part)).map(([, params]) => params);

beforeEach(() => void h.query.mockReset());

describe('requestSnapshot', () => {
  const request = () => requestSnapshot('u1', 'd1', NOW);

  it('a free owner with a complete page report on the hostname is queued', async () => {
    database({ reports: ['https://www.Example.com/pricing'], inserted: 'queued' });
    expect(await request()).toBe('queued');
    expect(calls('INSERT INTO ai_snapshots')).toEqual([
      ['u1', 'd1', 'example.com', NOW, new Date('2026-11-15T10:00:00Z'), null],
    ]);
  });

  it('a request from one report uses only that report and keeps its id', async () => {
    database({ oneReport: 'https://www.example.com/a', inserted: 'queued' });
    expect(await requestSnapshot('u1', 'd1', NOW, 'r1')).toBe('queued');
    expect(calls('FROM analysis_reports')).toEqual([['r1', 'u1']]);
    expect(calls('INSERT INTO ai_snapshots')[0]).toEqual([
      'u1',
      'd1',
      'example.com',
      NOW,
      new Date('2026-11-15T10:00:00Z'),
      'r1',
    ]);
  });

  it('a request from a report that the account cannot use, or of another host, is not eligible', async () => {
    for (const oneReport of [undefined, 'https://blog.example.com/a']) {
      database({ oneReport, reports: ['https://example.com/'], inserted: 'queued' });
      expect(await requestSnapshot('u1', 'd1', NOW, 'r1')).toBe('not_eligible');
    }
    expect(calls('INSERT')).toEqual([]);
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
