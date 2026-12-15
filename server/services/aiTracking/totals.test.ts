import { beforeEach, describe, expect, it, vi } from 'vitest';

/** The decisions of totals.ts on a mocked pool. The SQL is proven in server/tests/aiTrackingTotals.db.test.ts. */
const h = vi.hoisted(() => {
  const query = vi.fn();
  const release = vi.fn();
  return { query, release, connect: vi.fn(async () => ({ query, release })) };
});
vi.mock('../../db', () => ({ pool: { connect: h.connect }, db: {} }));

import { recomputeWeek } from './totals';

const MONDAY = '2026-12-14';
const track = (over: Record<string, unknown> = {}) => ({
  kind: 'track',
  engine: 'chatgpt',
  branded: false,
  runDate: MONDAY,
  status: 'done',
  emptyAnswer: false,
  aioPresent: null,
  mentioned: true,
  cited: false,
  ...over,
});

/** The fake database keeps the kind filter of the query: without it, the snapshot fact comes back too. */
function withFacts(facts: ReturnType<typeof track>[], domainExists = true) {
  h.query.mockImplementation(async (text: string) => {
    if (text.includes('FROM domains')) return { rows: domainExists ? [{ id: 'd1' }] : [] };
    if (text.includes('FROM ai_tracking_runs')) {
      return { rows: facts.filter((f) => !text.includes("kind = 'track'") || f.kind === 'track') };
    }
    return { rows: [], rowCount: 0 };
  });
}
const call = (part: string) =>
  h.query.mock.calls.find(([text]) => String(text).includes(part)) as [string, unknown[]];
const statements = () => h.query.mock.calls.map(([text]) => String(text).trim().split(/\s/)[0]);

/** The stored columns of one group, by position in the upsert: see UPSERT_SQL. */
function upserted(engine: string, branded: boolean) {
  const [, params] = call('INSERT INTO ai_tracking_weekly');
  const [, , engines, flags, ...columns] = params as [string, string, string[], boolean[], ...any];
  const at = engines.findIndex((e, i) => e === engine && flags[i] === branded);
  const names = [
    'answers',
    'mentioned',
    'cited',
    'aioQueries',
    'aioPresent',
    'runDays',
    'lowPct',
    'highPct',
  ];
  return at === -1
    ? null
    : Object.fromEntries(names.map((n, i) => [n, (columns as unknown[][])[i][at]]));
}

beforeEach(() => {
  h.query.mockReset();
  h.release.mockReset();
});

describe('recomputeWeek', () => {
  it('upserts one row per engine and branded flag, and ignores snapshot runs', async () => {
    withFacts([
      track(),
      track({ engine: 'gemini', mentioned: false, cited: true, runDate: '2026-12-16' }),
      track({ engine: 'aioverview', aioPresent: true, runDate: '2026-12-16' }),
      track({ kind: 'snapshot' }),
    ]);
    await recomputeWeek('d1', MONDAY);

    expect(call('FROM ai_tracking_runs')[1]).toEqual(['d1', MONDAY, '2026-12-21']);
    expect(upserted('all', false)).toEqual({
      answers: 3,
      mentioned: 2,
      cited: 1,
      aioQueries: 1,
      aioPresent: 1,
      runDays: 2,
      lowPct: 50,
      highPct: 100,
    });
    expect(upserted('chatgpt', false)).toMatchObject({ answers: 1, mentioned: 1, lowPct: null });
    expect(upserted('gemini', false)).toMatchObject({ answers: 1, mentioned: 0, cited: 1 });
    expect(upserted('aimode', false)).toBeNull();
    expect(upserted('all', true)).toBeNull();
    expect(h.release).toHaveBeenCalledTimes(1);
  });

  it('keeps branded and unbranded prompts apart', async () => {
    withFacts([track(), track({ branded: true, mentioned: false }), track({ branded: true })]);
    await recomputeWeek('d1', MONDAY);
    expect(upserted('all', false)).toMatchObject({ answers: 1, mentioned: 1 });
    expect(upserted('all', true)).toMatchObject({ answers: 2, mentioned: 1 });
  });

  it('a week without facts stores nothing and removes the old rows', async () => {
    withFacts([]);
    await recomputeWeek('d1', MONDAY);
    expect(call('INSERT INTO ai_tracking_weekly')).toBeUndefined();
    expect(call('DELETE FROM ai_tracking_weekly')[1]).toEqual(['d1', MONDAY, [], []]);
    expect(statements().at(-1)).toBe('COMMIT');
  });

  it('a deleted domain is a no-op, not an error', async () => {
    withFacts([track()], false);
    await recomputeWeek('d1', MONDAY);
    expect(call('ai_tracking_weekly')).toBeUndefined();
    expect(h.release).toHaveBeenCalledTimes(1);
  });

  it('takes the lock of the week before it reads the facts', async () => {
    withFacts([track()]);
    await recomputeWeek('d1', MONDAY);
    const texts = h.query.mock.calls.map(([text]) => String(text));
    const lock = texts.findIndex((text) => text.includes('pg_advisory_xact_lock'));
    expect(lock).toBeGreaterThan(-1);
    expect(lock).toBeLessThan(texts.findIndex((text) => text.includes('FROM ai_tracking_runs')));
  });
});
