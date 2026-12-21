import { describe, expect, it, vi } from 'vitest';

vi.mock('../../db', () => ({ pool: { query: vi.fn(), connect: vi.fn() } }));

import { applySelectionRules } from './select';

const url = (n: number) => `https://www.reddit.com/r/crm/comments/id${n}/`;
const set = (...n: number[]) => new Set(n.map(url));
const thread = (n: number, extra: Record<string, unknown> = {}) => ({
  url: url(n),
  fit: `fit ${n}`,
  promptIds: ['p1'],
  ...extra,
});
const topic = (urls: string[], extra: Record<string, unknown> = {}) => ({
  title: 'Title',
  question: 'The question?',
  postUrls: urls,
  promptIds: ['p1'],
  ...extra,
});

const base = {
  postUrls: set(1, 2, 3, 4, 5, 6, 7, 8),
  citedUrls: set(1, 3, 4),
  earlierCardUrls: set(6),
  promptIds: new Set(['p1', 'p2']),
};

describe('applySelectionRules', () => {
  it('keeps model order, drops unknown and earlier threads, and keeps at most 2 cited', () => {
    const raw = {
      // 1 cited, 2, 3 cited, 4 cited (third: dropped), 99 unknown, 6 shown last week, 7
      threads: [thread(1), thread(2), thread(3), thread(4), thread(99), thread(6), thread(7)],
      topics: [],
    };
    const out = applySelectionRules(raw, base);
    expect(out.threads.map((t) => t.url)).toEqual([url(1), url(2), url(3), url(7)]);
    expect(out.threads.filter((t) => t.cited)).toHaveLength(2);
    expect(out.threads.map((t) => t.cited)).toEqual([true, false, true, false]);
  });

  it('keeps at most 5 threads', () => {
    const raw = { threads: [1, 2, 5, 7, 8, 1, 2].map((n) => thread(n)), topics: [] };
    // 1 and 2 repeat: a thread is kept once
    const out = applySelectionRules(raw, { ...base, citedUrls: new Set() });
    expect(out.threads.map((t) => t.url)).toEqual([1, 2, 5, 7, 8].map(url));
    const many = {
      threads: [1, 2, 3, 4, 5, 7, 8].map((n) => thread(n)),
      topics: [],
    };
    expect(applySelectionRules(many, { ...base, citedUrls: new Set() }).threads).toHaveLength(5);
  });

  it('derives cited from the stored posts, not from the model', () => {
    const out = applySelectionRules(
      { threads: [thread(2, { cited: true }), thread(1, { cited: false })], topics: [] },
      base,
    );
    expect(out.threads.map((t) => t.cited)).toEqual([false, true]);
  });

  it('cuts fit to 160 characters', () => {
    const out = applySelectionRules(
      { threads: [thread(2, { fit: 'x'.repeat(300) })], topics: [] },
      base,
    );
    expect(out.threads[0].fit).toHaveLength(160);
  });

  it('drops unknown prompt ids', () => {
    const out = applySelectionRules(
      {
        threads: [thread(2, { promptIds: ['p2', 'zzz'] })],
        topics: [topic([url(1), url(2)], { promptIds: ['zzz', 'p1'] })],
      },
      base,
    );
    expect(out.threads[0].promptIds).toEqual(['p2']);
    expect(out.topics[0].promptIds).toEqual(['p1']);
  });

  it('drops a topic with fewer than 2 known post urls and keeps at most 3 topics', () => {
    const out = applySelectionRules(
      {
        threads: [],
        topics: [
          topic([url(1), url(99)]),
          topic([url(1), url(2)], { title: 'A' }),
          topic([url(2), url(3)], { title: 'B' }),
          topic([url(3), url(4), url(99)], { title: 'C' }),
          topic([url(4), url(5)], { title: 'D' }),
        ],
      },
      base,
    );
    expect(out.topics.map((t) => t.title)).toEqual(['A', 'B', 'C']);
    expect(out.topics[2].postUrls).toEqual([url(3), url(4)]);
  });

  it('gives an empty selection for a bad shape', () => {
    const empty = { threads: [], topics: [] };
    expect(applySelectionRules(null, base)).toEqual(empty);
    expect(applySelectionRules('text', base)).toEqual(empty);
    expect(applySelectionRules({ threads: 'x', topics: [] }, base)).toEqual(empty);
    expect(applySelectionRules({ threads: [{ url: 1 }], topics: [] }, base)).toEqual(empty);
  });
});
