import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ query: vi.fn() }));
vi.mock('../../db', () => ({ pool: { query: h.query }, db: {} }));

import { progressOf, readProgress, type ProgressRow } from './progress';

const NOW = new Date('2026-12-18T05:30:00Z');
const minutesAgo = (m: number) => new Date(NOW.getTime() - m * 60_000);

const row = (over: Partial<ProgressRow> = {}): ProgressRow => ({
  done: 0,
  total: 96,
  created_at: minutesAgo(1),
  first_submitted_at: null,
  recent_done: 0,
  ...over,
});
const live = { paused: false };

describe('progressOf', () => {
  it('is null without an open run day', () => {
    expect(progressOf(row({ total: 0 }), NOW, live)).toBeNull();
  });

  it('gives a range before the first answers', () => {
    expect(progressOf(row(), NOW, live)).toEqual({
      done: 0,
      total: 96,
      eta: { kind: 'range', low: 10, high: 35 },
    });
  });

  it('gives a range while too few answers are in to measure the speed', () => {
    const progress = progressOf(
      row({ done: 3, recent_done: 3, first_submitted_at: minutesAgo(3) }),
      NOW,
      live,
    );
    expect(progress?.eta).toEqual({ kind: 'range', low: 10, high: 35 });
  });

  it('estimates from the speed since the first submit', () => {
    const progress = progressOf(
      row({ done: 40, recent_done: 40, first_submitted_at: minutesAgo(10) }),
      NOW,
      live,
    );
    // 56 left at 4 answers a minute.
    expect(progress).toEqual({ done: 40, total: 96, eta: { kind: 'minutes', minutes: 14 } });
  });

  it('measures the speed of the last 15 minutes in a long run', () => {
    const progress = progressOf(
      row({ done: 69, recent_done: 30, first_submitted_at: minutesAgo(30) }),
      NOW,
      live,
    );
    // 27 left at 2 answers a minute.
    expect(progress?.eta).toEqual({ kind: 'minutes', minutes: 14 });
  });

  it('never says less than 1 minute', () => {
    const progress = progressOf(
      row({ done: 95, recent_done: 95, first_submitted_at: minutesAgo(10) }),
      NOW,
      live,
    );
    expect(progress?.eta).toEqual({ kind: 'minutes', minutes: 1 });
  });

  it('gives no time when no answer came in the last 15 minutes', () => {
    const progress = progressOf(
      row({ done: 9, recent_done: 0, first_submitted_at: minutesAgo(30) }),
      NOW,
      live,
    );
    expect(progress).toEqual({ done: 9, total: 96, eta: { kind: 'none' } });
  });

  it('gives no time when nothing was sent 15 minutes after the plan', () => {
    expect(progressOf(row({ created_at: minutesAgo(20) }), NOW, live)?.eta).toEqual({
      kind: 'none',
    });
  });

  it('gives no time when the submits are paused', () => {
    const progress = progressOf(
      row({ done: 40, recent_done: 40, first_submitted_at: minutesAgo(10) }),
      NOW,
      { paused: true },
    );
    expect(progress?.eta).toEqual({ kind: 'none' });
  });
});

describe('readProgress', () => {
  beforeEach(() => h.query.mockReset());

  it('reads the newest run day with an open run of the domain', async () => {
    h.query.mockResolvedValue({ rows: [row({ done: 40, total: 96 })] });
    const progress = await readProgress('d1', NOW, live);
    expect(progress).toMatchObject({ done: 40, total: 96 });
    const [sql, params] = h.query.mock.calls[0];
    expect(sql).toContain("status IN ('pending', 'submitted')");
    expect(sql).toContain("kind = 'track'");
    expect(sql).toContain('run_date >= $3::date');
    // Today and yesterday (UTC): an older open day is stuck, not in progress.
    expect(params).toEqual(['d1', minutesAgo(15), '2026-12-17']);
  });

  it('is null when the query finds no open day', async () => {
    h.query.mockResolvedValue({ rows: [row({ total: 0, created_at: null })] });
    expect(await readProgress('d1', NOW, live)).toBeNull();
  });
});
