import { describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ query: vi.fn() }));
vi.mock('../../db', () => ({ pool: { query: h.query }, db: {} }));

import { groupCandidates, readCitedRows, type CitedRow } from './candidates';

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
    text: null,
    entities: [],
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

  it('own_site comes from the answer text', () => {
    const url = 'https://magichour.ai/';
    const rows = [row({ url, host: 'magichour.ai', text: 'Try Magic Hour for this.' })];
    const [c] = groupCandidates(rows, SITE);
    expect(c.kind).toBe('own_site');
    expect(c.exampleUrls).toEqual([url]);
  });

  it('own_site reads the texts of the answers that name the brand too', () => {
    const url = 'https://magichour.ai/';
    const rows = [
      row({ url, host: 'magichour.ai' }),
      row({ url, host: 'magichour.ai', mentioned: true, text: 'Magic Hour is a tool.' }),
    ];
    expect(groupCandidates(rows, SITE)[0].kind).toBe('own_site');
  });

  it('a platform is never own_site', () => {
    const rows = [
      row({ url: 'https://www.youtube.com/a', host: 'www.youtube.com', text: 'youtube' }),
    ];
    expect(groupCandidates(rows, SITE)[0].kind).toBe('platform');
  });

  it('a plain article has kind article', () => {
    expect(groupCandidates([row({ text: 'nothing here' })], SITE)[0].kind).toBe('article');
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
          text: null,
          entities: null,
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
        text: null,
        entities: [],
      },
    ]);
  });
});
