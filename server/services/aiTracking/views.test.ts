import { beforeEach, describe, expect, it, vi } from 'vitest';

/** The shaping of the rows on a mocked pool. The SQL is proven in server/tests/aiTrackingViews.db.test.ts. */
const h = vi.hoisted(() => ({
  query: vi.fn(),
  getSpendStatus: vi.fn(),
  getFixMarkers: vi.fn(),
  loadTarget: vi.fn(),
  searchConsoleState: vi.fn(),
  readProgress: vi.fn(),
  submitsPaused: vi.fn(),
  startBlockOf: vi.fn(),
}));
vi.mock('../../db', () => ({ pool: { query: h.query }, db: {} }));
vi.mock('./spend', () => ({ getSpendStatus: h.getSpendStatus }));
vi.mock('../searchConsole/history', () => ({ getFixMarkers: h.getFixMarkers }));
vi.mock('../searchConsole/liveData', () => ({ loadTarget: h.loadTarget }));
vi.mock('../searchConsole/googleClient', () => ({ searchConsoleState: h.searchConsoleState }));
vi.mock('./progress', () => ({ readProgress: h.readProgress }));
vi.mock('./submitPause', () => ({ submitsPaused: h.submitsPaused }));
vi.mock('./activations', () => ({ startBlockOf: h.startBlockOf }));

import { getAnswer, getOverview, getProfileView } from './views';

/** A Tuesday. Its week starts on 2026-12-14. */
const NOW = new Date('2026-12-15T10:00:00Z');

interface World {
  profile?: Record<string, unknown> | null;
  weeks?: Record<string, unknown>[];
  promptChanges?: string[];
  topSources?: { host: string; count: number }[];
  prompts?: Record<string, unknown>[];
  answer?: Record<string, unknown> | null;
  sources?: Record<string, unknown>[];
}

function database(w: World) {
  const profile = {
    status: 'active',
    reviewed: true,
    schedule: 'mwf',
    next_run_date: '2026-12-16',
    verified: true,
    brand_names: ['GenReady'],
    country: 'US',
    language: 'en',
    ...w.profile,
  };
  h.query.mockImplementation(async (text: string) => {
    if (text.includes('FROM ai_tracking_profiles'))
      return { rows: w.profile === null ? [] : [profile] };
    if (text.includes('FROM ai_tracking_weekly')) return { rows: w.weeks ?? [] };
    if (text.includes('AS day')) return { rows: (w.promptChanges ?? []).map((day) => ({ day })) };
    if (text.includes('GROUP BY u.host')) return { rows: w.topSources ?? [] };
    if (text.includes('CROSS JOIN unnest')) return { rows: w.prompts ?? [] };
    if (text.includes('ai_answer_texts')) return { rows: w.answer ? [w.answer] : [] };
    if (text.includes('FROM ai_answer_sources')) return { rows: w.sources ?? [] };
    throw new Error(`unexpected query: ${text}`);
  });
}

const week = (over: Record<string, unknown> = {}) => ({
  week_start: '2026-12-14',
  engine: 'all',
  branded: false,
  answers: 0,
  mentioned: 0,
  cited: 0,
  aio_queries: 0,
  aio_present: 0,
  run_days: 0,
  low_pct: null,
  high_pct: null,
  ...over,
});

beforeEach(() => {
  for (const mock of Object.values(h)) mock.mockReset();
  h.getSpendStatus.mockResolvedValue({ level: 'ok', usedUsd: 1, capUsd: 100 });
  h.getFixMarkers.mockResolvedValue([]);
  h.loadTarget.mockResolvedValue('no_property');
  h.searchConsoleState.mockReturnValue('enabled');
  h.readProgress.mockResolvedValue(null);
  h.submitsPaused.mockReturnValue(false);
  h.startBlockOf.mockResolvedValue(null);
});

describe('getOverview', () => {
  const overview = (range: '12w' | '6m' | 'all' = '12w') => getOverview('u1', 'd1', range, NOW);

  it('a domain without a reviewed profile is not set up', async () => {
    h.getSpendStatus.mockResolvedValue({ level: 'capped', usedUsd: 100, capUsd: 100 });
    for (const profile of [null, { status: 'draft', reviewed: false, next_run_date: null }]) {
      database({ profile });
      expect(await overview()).toEqual({
        state: 'not_set_up',
        capacity: 'ok',
        nextCheck: null,
        latestWeek: null,
        series: [],
        markers: [],
        promptChanges: [],
        topSources: [],
        searchConsoleAvailable: false,
        progress: null,
        startLimit: null,
      });
    }
    expect(h.startBlockOf).not.toHaveBeenCalled();
  });

  it('a draft at the start limit has the limit and the day of its start', async () => {
    database({ profile: { status: 'draft', next_run_date: null } });
    h.startBlockOf.mockResolvedValue({ limit: 5, nextStart: '2027-01-02' });
    expect((await overview()).startLimit).toEqual({ limit: 5, nextStart: '2027-01-02' });
    expect(h.startBlockOf).toHaveBeenCalledWith('u1', 'd1', NOW);
  });

  it('an active profile does not read the start limit', async () => {
    database({ profile: { status: 'active' } });
    expect((await overview()).startLimit).toBeNull();
    expect(h.startBlockOf).not.toHaveBeenCalled();
  });

  it('overview capacity is waiting for a draft at high spend and delayed when capped', async () => {
    const capacityAt = async (profile: Record<string, unknown>, level: string) => {
      h.getSpendStatus.mockResolvedValue({ level, usedUsd: 1, capUsd: 100 });
      database({ profile });
      return (await overview()).capacity;
    };
    const draft = { status: 'draft', next_run_date: null };
    expect(await capacityAt(draft, 'ok')).toBe('ok');
    expect(await capacityAt(draft, 'high')).toBe('waiting');
    expect(await capacityAt(draft, 'capped')).toBe('waiting');
    expect(await capacityAt({ status: 'active' }, 'ok')).toBe('ok');
    expect(await capacityAt({ status: 'active' }, 'high')).toBe('ok');
    expect(await capacityAt({ status: 'active' }, 'capped')).toBe('delayed');
    expect(await capacityAt({ status: 'paused' }, 'ok')).toBe('delayed');
  });

  it('holds no spend number', async () => {
    h.getSpendStatus.mockResolvedValue({ level: 'capped', usedUsd: 98.76, capUsd: 123.45 });
    database({});
    const text = JSON.stringify(await overview());
    expect(text).not.toContain('98.76');
    expect(text).not.toContain('123.45');
  });

  it('the next check is the planned day, and a missed day gives the next one of the schedule', async () => {
    const nextCheck = async (profile: Record<string, unknown>) => {
      database({ profile });
      return (await overview()).nextCheck;
    };
    expect(await nextCheck({ next_run_date: '2026-12-18' })).toBe('2026-12-18');
    expect(await nextCheck({ next_run_date: '2026-12-11' })).toBe('2026-12-16');
    expect(await nextCheck({ next_run_date: null })).toBe('2026-12-16');
    expect(await nextCheck({ verified: false })).toBeNull();
    expect(await nextCheck({ status: 'draft', next_run_date: null })).toBeNull();
  });

  it('makes the percentages from the stored totals, with branded prompts apart', async () => {
    database({
      weeks: [
        week({ answers: 8, mentioned: 2, cited: 1, run_days: 2, low_pct: 20, high_pct: 30 }),
        week({ engine: 'chatgpt', answers: 4, mentioned: 2, cited: 1 }),
        week({ engine: 'aioverview', answers: 0, aio_queries: 4, aio_present: 1 }),
        week({ branded: true, answers: 4, mentioned: 3 }),
        week({ branded: true, engine: 'gemini', answers: 4, mentioned: 3 }),
      ],
    });
    const none = { answers: 0, mentionedPct: null, citedPct: null, aioPresentPct: null };
    const expected = {
      weekStart: '2026-12-14',
      answers: 8,
      mentionedPct: 25,
      citedPct: 12.5,
      lowPct: 20,
      highPct: 30,
      runDays: 2,
      engines: [
        { engine: 'chatgpt', answers: 4, mentionedPct: 50, citedPct: 25, aioPresentPct: null },
        { ...none, engine: 'aioverview', aioPresentPct: 25 },
        { ...none, engine: 'aimode' },
        { ...none, engine: 'gemini' },
      ],
      branded: { answers: 4, mentionedPct: 75 },
    };
    const view = await overview();
    expect(view.latestWeek).toEqual(expected);
    expect(view.series).toEqual([expected]);
  });

  it('a week without answers has null percentages, and without branded rows branded is null', async () => {
    database({ weeks: [week()] });
    expect((await overview()).latestWeek).toMatchObject({
      answers: 0,
      mentionedPct: null,
      citedPct: null,
      branded: null,
    });
  });

  it('shows the newest week also when it is before the range, with an empty series', async () => {
    database({ weeks: [week({ week_start: '2026-01-05', answers: 1 })] });
    const view = await overview();
    expect(view.latestWeek?.weekStart).toBe('2026-01-05');
    expect(view.series).toEqual([]);
    expect(h.getFixMarkers).not.toHaveBeenCalled();
  });

  it('reads the markers and the prompt changes from the first week of the series', async () => {
    const markers = [{ date: '2026-12-08', fixes: [] }];
    h.getFixMarkers.mockResolvedValue(markers);
    database({
      weeks: [week({ week_start: '2026-12-07' }), week()],
      promptChanges: ['2026-12-09'],
      topSources: [{ host: 'example.org', count: 3 }],
    });
    const view = await overview();
    expect(h.getFixMarkers).toHaveBeenCalledWith('d1', '2026-12-07');
    expect(view).toMatchObject({
      markers,
      promptChanges: ['2026-12-09'],
      topSources: [{ host: 'example.org', count: 3 }],
    });
  });

  it('Search Console is available only when it is on and the property is connected', async () => {
    database({ profile: null });
    const available = async () => (await overview()).searchConsoleAvailable;
    h.loadTarget.mockResolvedValue({ connectionStatus: 'active' });
    expect(await available()).toBe(true);
    h.loadTarget.mockResolvedValue({ connectionStatus: 'revoked' });
    expect(await available()).toBe(false);
    h.loadTarget.mockResolvedValue({ connectionStatus: 'active' });
    h.searchConsoleState.mockReturnValue('disabled');
    expect(await available()).toBe(false);
  });
});

describe('getOverview: the progress of a run day', () => {
  const PROGRESS = { done: 69, total: 96, eta: { kind: 'minutes', minutes: 8 } };

  it('a domain that is not set up has no progress and no progress read', async () => {
    database({ profile: null });
    expect((await getOverview('u1', 'd1', '12w', NOW)).progress).toBeNull();
    expect(h.readProgress).not.toHaveBeenCalled();
  });

  it('passes the progress of the open run day', async () => {
    database({});
    h.readProgress.mockResolvedValue(PROGRESS);
    expect((await getOverview('u1', 'd1', '12w', NOW)).progress).toEqual(PROGRESS);
    expect(h.readProgress).toHaveBeenCalledWith('d1', NOW, { paused: false });
  });

  it('reads the progress as paused when the checks are delayed or the submits paused', async () => {
    database({});
    h.getSpendStatus.mockResolvedValue({ level: 'capped', usedUsd: 100, capUsd: 100 });
    await getOverview('u1', 'd1', '12w', NOW);
    expect(h.readProgress).toHaveBeenLastCalledWith('d1', NOW, { paused: true });
    h.getSpendStatus.mockResolvedValue({ level: 'ok', usedUsd: 1, capUsd: 100 });
    h.submitsPaused.mockReturnValue(true);
    await getOverview('u1', 'd1', '12w', NOW);
    expect(h.readProgress).toHaveBeenLastCalledWith('d1', NOW, { paused: true });
  });
});

describe('getProfileView', () => {
  const row = (over: Record<string, unknown> = {}) => ({
    id: 'p1',
    text: 'the prompt',
    search_query: 'the query',
    group: 'topic',
    branded: false,
    source: 'user',
    engine: 'chatgpt',
    run_id: 'r1',
    run_date: '2026-12-14',
    status: 'done',
    counted: true,
    mentioned: false,
    cited: false,
    aio_present: null,
    ...over,
  });

  it('a domain without a profile has an empty view', async () => {
    database({ profile: null });
    expect(await getProfileView('d1')).toEqual({
      brandNames: [],
      country: null,
      language: null,
      prompts: [],
    });
  });

  it('groups the runs by prompt, with null for an engine without a run', async () => {
    database({
      prompts: [
        row({ mentioned: true }),
        row({ engine: 'gemini', run_id: null, run_date: null, status: null, counted: null }),
        row({ id: 'p2', run_id: 'r2', cited: true }),
      ],
    });
    const view = await getProfileView('d1');
    expect(view).toMatchObject({ brandNames: ['GenReady'], country: 'US', language: 'en' });
    expect(view.prompts).toEqual([
      {
        id: 'p1',
        text: 'the prompt',
        searchQuery: 'the query',
        group: 'topic',
        branded: false,
        source: 'user',
        latest: {
          chatgpt: { runId: 'r1', runDate: '2026-12-14', result: 'named' },
          aioverview: null,
          aimode: null,
          gemini: null,
        },
      },
      expect.objectContaining({
        id: 'p2',
        latest: expect.objectContaining({
          chatgpt: { runId: 'r2', runDate: '2026-12-14', result: 'cited' },
        }),
      }),
    ]);
  });

  it.each([
    ['pending', { status: 'pending', counted: false }],
    ['pending', { status: 'submitted', counted: false }],
    ['failed', { status: 'failed', counted: false }],
    ['named', { mentioned: true }],
    ['cited', { cited: true }],
    ['named_cited', { mentioned: true, cited: true }],
    ['not_named', {}],
    // An empty answer: it is not in the percentages, so "not named" would be wrong.
    ['failed', { counted: false }],
    ['no_aio', { engine: 'aioverview', aio_present: false, counted: false }],
    ['not_named', { engine: 'gemini', aio_present: false }],
  ])('shows %s for %j', async (result, over) => {
    const run = row(over);
    database({ prompts: [run] });
    const { prompts } = await getProfileView('d1');
    expect(prompts[0].latest[run.engine as 'chatgpt']?.result).toBe(result);
  });
});

describe('getAnswer', () => {
  const answer = {
    run_id: 'r1',
    engine: 'chatgpt',
    run_date: '2026-12-14',
    prompt: 'the prompt',
    text: 'the answer',
    text_created_at: new Date('2026-12-14T10:00:00Z'),
  };

  it('getAnswer returns text null after 90 days and null for a run of another domain', async () => {
    database({ answer });
    expect(await getAnswer('d1', 'r1', NOW)).toEqual({
      runId: 'r1',
      engine: 'chatgpt',
      runDate: '2026-12-14',
      prompt: 'the prompt',
      text: 'the answer',
      sources: [],
    });
    const ninetyDays = 90 * 86_400_000;
    database({
      answer: { ...answer, text_created_at: new Date(NOW.getTime() - ninetyDays - 1) },
    });
    expect((await getAnswer('d1', 'r1', NOW))?.text).toBeNull();
    database({ answer: { ...answer, text: null, text_created_at: null } });
    expect((await getAnswer('d1', 'r1', NOW))?.text).toBeNull();

    database({ answer: null });
    expect(await getAnswer('d2', 'r1', NOW)).toBeNull();
    const [, params] = h.query.mock.calls.at(-1)!;
    expect(params).toEqual(['r1', 'd2']);
  });

  it('returns only http and https sources', async () => {
    const source = (position: number, url: string) => ({ position, url, label: null });
    const urls = ['https://a.example/', 'javascript:alert(1)', 'http://b.example/', '/relative'];
    database({ answer, sources: urls.map((url, i) => source(i + 1, url)) });
    expect((await getAnswer('d1', 'r1', NOW))?.sources).toEqual([
      source(1, 'https://a.example/'),
      source(3, 'http://b.example/'),
    ]);
  });
});
