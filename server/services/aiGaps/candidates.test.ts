import { describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ query: vi.fn() }));
vi.mock('../../db', () => ({ pool: { query: h.query }, db: {} }));

import {
  applyOwnSite,
  groupCandidates,
  readAnswerFacts,
  readCitedRows,
  type CitedRow,
} from './candidates';

let seq = 0;
function row(over: Partial<CitedRow> = {}): CitedRow {
  seq += 1;
  return {
    url: `https://zapier.com/blog/post-${seq}/`,
    host: 'zapier.com',
    label: null,
    runId: `run-${seq}`,
    promptId: 'p1',
    mentioned: false,
    runDate: '2026-12-10',
    ...over,
  };
}

const SITE = 'hdrobots.com';

describe('groupCandidates', () => {
  it('drops the own host and its subdomains', () => {
    const rows = [
      row({ url: 'https://hdrobots.com/a', host: 'hdrobots.com' }),
      row({ url: 'https://blog.hdrobots.com/b', host: 'blog.hdrobots.com' }),
      row({ url: 'https://zapier.com/x', host: 'zapier.com' }),
    ];
    expect(groupCandidates(rows, SITE).map((c) => c.placeKey)).toEqual(['https://zapier.com/x']);
  });

  it('drops a place when every citing answer names the brand', () => {
    const url = 'https://zapier.com/x';
    const rows = [row({ url, mentioned: true }), row({ url, mentioned: true })];
    expect(groupCandidates(rows, SITE)).toEqual([]);
  });

  it('answers counts only the answers that do not name the brand', () => {
    const url = 'https://zapier.com/x';
    const rows = [row({ url }), row({ url, mentioned: true }), row({ url })];
    const [c] = groupCandidates(rows, SITE);
    expect(c.answers).toBe(2);
  });

  it('counts the answers that cite a place twice once', () => {
    const url = 'https://zapier.com/x';
    const rows = [row({ url, runId: 'same' }), row({ url, runId: 'same' }), row({ url })];
    expect(groupCandidates(rows, SITE)[0].answers).toBe(2);
  });

  it('score is answers x distinct prompts', () => {
    const a = 'https://a.example/x';
    const b = 'https://b.example/x';
    const rows = [
      row({ url: a, host: 'a.example', promptId: 'p1' }),
      row({ url: a, host: 'a.example', promptId: 'p1' }),
      row({ url: a, host: 'a.example', promptId: 'p2' }),
      row({ url: a, host: 'a.example', promptId: 'p2' }),
      ...Array.from({ length: 6 }, () => row({ url: b, host: 'b.example', promptId: 'p1' })),
    ];
    const out = groupCandidates(rows, SITE);
    expect(out.map((c) => [c.placeKey, c.score, c.promptIds.length])).toEqual([
      [a, 8, 2],
      [b, 6, 1],
    ]);
  });

  it('promptIds and lastCited come from the answers that do not name the brand', () => {
    const url = 'https://zapier.com/x';
    const rows = [
      row({ url, promptId: 'p1', runDate: '2026-12-01' }),
      row({ url, promptId: 'p2', runDate: '2026-12-15', mentioned: true }),
    ];
    const [c] = groupCandidates(rows, SITE);
    expect(c.promptIds).toEqual(['p1']);
    expect(c.lastCited).toBe('2026-12-01');
  });

  it('a platform is one place with up to 5 example URLs, the most cited first', () => {
    const rows = Array.from({ length: 7 }, (_, i) =>
      row({ url: `https://www.youtube.com/watch?v=${i}`, host: 'www.youtube.com' }),
    );
    rows.push(row({ url: 'https://www.youtube.com/watch?v=6', host: 'www.youtube.com' }));
    const out = groupCandidates(rows, SITE);
    expect(out).toHaveLength(1);
    expect(out[0].placeKey).toBe('host:youtube.com');
    expect(out[0].kind).toBe('platform');
    expect(out[0].title).toBeNull();
    expect(out[0].answers).toBe(8);
    expect(out[0].exampleUrls).toHaveLength(5);
    expect(out[0].exampleUrls[0]).toBe('https://www.youtube.com/watch?v=6');
    expect(out[0].exampleUrls.slice(1)).toEqual([
      'https://www.youtube.com/watch?v=0',
      'https://www.youtube.com/watch?v=1',
      'https://www.youtube.com/watch?v=2',
      'https://www.youtube.com/watch?v=3',
    ]);
  });

  it('a plain article has kind article', () => {
    expect(groupCandidates([row()], SITE)[0].kind).toBe('article');
  });

  it('title is the first label of the URL', () => {
    const [c] = groupCandidates([row({ label: 'Best tools 2026' })], SITE);
    expect(c.title).toBe('Best tools 2026');
  });

  it('sorts by score, answers, last cited, then place key', () => {
    const mk = (url: string, n: number, runDate: string) =>
      Array.from({ length: n }, () => row({ url, host: 'a.example', runDate }));
    const out = groupCandidates(
      [
        ...mk('https://a.example/b', 2, '2026-12-01'),
        ...mk('https://a.example/a', 2, '2026-12-01'),
        ...mk('https://a.example/c', 2, '2026-12-09'),
        ...mk('https://a.example/d', 3, '2026-12-01'),
      ],
      SITE,
    );
    expect(out.map((c) => c.placeKey)).toEqual([
      'https://a.example/d',
      'https://a.example/c',
      'https://a.example/a',
      'https://a.example/b',
    ]);
  });
});

describe('readCitedRows', () => {
  it('sends the domain and the first day out of the window as parameters', async () => {
    h.query.mockResolvedValueOnce({
      rows: [
        {
          url: 'https://a.example/x',
          host: 'a.example',
          label: null,
          run_id: 'r1',
          prompt_id: 'p1',
          mentioned: false,
          run_date: '2026-12-01',
        },
      ],
    });
    const rows = await readCitedRows('dom-1', new Date('2026-12-18T10:00:00Z'));
    const [sql, params] = h.query.mock.calls[0];
    expect(params).toEqual(['dom-1', '2026-11-20']);
    expect(sql).not.toContain('dom-1');
    expect(rows).toEqual([
      {
        url: 'https://a.example/x',
        host: 'a.example',
        label: null,
        runId: 'r1',
        promptId: 'p1',
        mentioned: false,
        runDate: '2026-12-01',
      },
    ]);
  });
});

describe('citingRunIds', () => {
  it('an article lists all its window runs, also the ones that name the brand, sorted', () => {
    const url = 'https://zapier.com/x';
    const rows = [
      row({ url, runId: 'r2' }),
      row({ url, runId: 'r3', mentioned: true }),
      row({ url, runId: 'r1' }),
    ];
    const [c] = groupCandidates(rows, SITE);
    expect(c.citingRunIds).toEqual(['r1', 'r2', 'r3']);
    expect(c.answers).toBe(2);
  });

  it('a platform has no citing run ids', () => {
    const rows = [row({ url: 'https://www.youtube.com/a', host: 'www.youtube.com' })];
    expect(groupCandidates(rows, SITE)[0].citingRunIds).toEqual([]);
  });
});

describe('applyOwnSite', () => {
  const article = (url: string, host: string, runIds: string[]) =>
    groupCandidates(
      runIds.map((runId) => row({ url, host, runId })),
      SITE,
    )[0];

  it('own_site comes from the answer text', () => {
    const c = article('https://magichour.ai/', 'magichour.ai', ['r1']);
    const out = applyOwnSite(
      [c],
      new Map([['r1', { text: 'Try Magic Hour for this.', entities: [] }]]),
    );
    expect(out[0].kind).toBe('own_site');
    expect(out[0].exampleUrls).toEqual(['https://magichour.ai/']);
  });

  it('own_site comes from the entities', () => {
    const c = article('https://x.ai/', 'x.ai', ['r1']);
    const out = applyOwnSite([c], new Map([['r1', { text: null, entities: ['X.ai'] }]]));
    expect(out[0].kind).toBe('own_site');
  });

  it('applyOwnSite reads the texts of mentioned answers too', () => {
    const url = 'https://magichour.ai/';
    const rows = [
      row({ url, host: 'magichour.ai', runId: 'r1' }),
      row({ url, host: 'magichour.ai', runId: 'r2', mentioned: true }),
    ];
    const [c] = groupCandidates(rows, SITE);
    const facts = new Map([
      ['r1', { text: 'nothing', entities: [] }],
      ['r2', { text: 'Magic Hour is a tool.', entities: [] }],
    ]);
    expect(applyOwnSite([c], facts)[0].kind).toBe('own_site');
  });

  it('applyOwnSite does not change a platform', () => {
    const [c] = groupCandidates(
      [row({ url: 'https://www.youtube.com/a', host: 'www.youtube.com', runId: 'r1' })],
      SITE,
    );
    const out = applyOwnSite([c], new Map([['r1', { text: 'youtube', entities: ['youtube'] }]]));
    expect(out[0].kind).toBe('platform');
  });

  it('keeps an article without a match and does not mutate the input', () => {
    const c = article('https://zapier.com/x', 'zapier.com', ['r1']);
    const before = JSON.stringify(c);
    const out = applyOwnSite([c], new Map([['r1', { text: 'a meeting tool', entities: [] }]]));
    expect(out[0].kind).toBe('article');
    expect(out[0]).not.toBe(c);
    expect(JSON.stringify(c)).toBe(before);
  });

  it('does not mutate the input when the kind changes', () => {
    const c = article('https://magichour.ai/', 'magichour.ai', ['r1']);
    applyOwnSite([c], new Map([['r1', { text: 'Magic Hour', entities: [] }]]));
    expect(c.kind).toBe('article');
  });
});

describe('readAnswerFacts', () => {
  it('returns an empty map without a query for no ids', async () => {
    h.query.mockClear();
    expect((await readAnswerFacts([])).size).toBe(0);
    expect(h.query).not.toHaveBeenCalled();
  });

  it('sends the ids as one parameter and maps the rows', async () => {
    h.query.mockClear();
    h.query.mockResolvedValueOnce({
      rows: [
        { id: 'r1', text: 'hello', entities: ['A'] },
        { id: 'r2', text: null, entities: null },
      ],
    });
    const facts = await readAnswerFacts(['r1', 'r2']);
    expect(h.query.mock.calls[0][1]).toEqual([['r1', 'r2']]);
    expect(facts.get('r1')).toEqual({ text: 'hello', entities: ['A'] });
    expect(facts.get('r2')).toEqual({ text: null, entities: [] });
  });
});
