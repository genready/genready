import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ query: vi.fn(), collectSetupInputs: vi.fn() }));
vi.mock('../../db', () => ({ pool: { query: h.query } }));
vi.mock('../aiTracking/setupInputs', () => ({ collectSetupInputs: h.collectSetupInputs }));

import { listenBriefInput } from './briefInput';

const NOW = new Date('2026-12-20T10:00:00Z');
const P1 = '11111111-1111-4111-8111-111111111111';
const THREAD = 'https://www.reddit.com/r/saas/comments/1abc2d/';
const row = (over: Record<string, unknown> = {}) => ({
  place_key: THREAD,
  kind: 'listen_thread',
  rank: 1,
  title: 'Which CRM?',
  answers: 0,
  prompt_ids: [P1],
  example_urls: [THREAD],
  note: 'Asks which CRM to use',
  ...over,
});

let posts: Record<string, unknown>[];
let citations: Record<string, unknown>[];

beforeEach(() => {
  posts = [
    {
      url: THREAD,
      community: 'saas',
      title: 'Which CRM?',
      excerpt: 'x'.repeat(900),
      top_comments: [{ text: 'Try a sheet.', score: 4 }, { bad: true }, { text: '', score: 1 }],
    },
  ];
  citations = [];
  h.query.mockReset().mockImplementation(async (sql: string) => {
    if (sql.includes('FROM ai_listen_posts')) return { rows: posts };
    if (sql.includes('ai_answer_sources')) return { rows: citations };
    if (sql.includes('FROM ai_tracking_prompts')) return { rows: [{ id: P1, text: 'best crm' }] };
    if (sql.includes('FROM ai_tracking_profiles')) return { rows: [{ brand_names: ['Acme'] }] };
    throw new Error(`unexpected sql: ${sql}`);
  });
  h.collectSetupInputs.mockReset().mockResolvedValue({
    hostname: 'acme.example',
    displayName: 'Acme',
    pages: [{ url: 'https://acme.example/?token=1#x', excerpt: 't' }],
    queries: ['secret query'],
  });
});

describe('listenBriefInput', () => {
  it('a fresh thread: the post with its comments, no answer excerpts, the note', async () => {
    const input = await listenBriefInput('u1', 'd1', row() as never, NOW);
    expect(input.kind).toBe('listen_thread');
    expect(input.answerExcerpts).toEqual([]);
    expect(input.pageText).toBeNull();
    expect(input.note).toBe('Asks which CRM to use');
    expect(input.siteHost).toBe('acme.example');
    expect(input.prompts).toEqual(['best crm']);
    expect(input.posts).toHaveLength(1);
    expect(input.posts![0].excerpt).toHaveLength(500);
    expect(input.posts![0].topComments).toEqual([{ text: 'Try a sheet.', score: 4 }]);
    expect(JSON.stringify(input)).not.toMatch(/secret query|token=1/);
    // A fresh thread reads no answers.
    for (const [sql] of h.query.mock.calls) expect(String(sql)).not.toMatch(/ai_answer_sources/);
  });

  it('a cited thread: the 3b excerpts of the answers that cite this thread, by thread key', async () => {
    citations = [
      { run_id: 'r1', engine: 'perplexity', url: `${THREAD}which_crm/`, excerpt: 'Answer one' },
      {
        run_id: 'r1',
        engine: 'perplexity',
        url: `${THREAD}which_crm/kx9z1/`,
        excerpt: 'Answer one',
      },
      {
        run_id: 'r2',
        engine: 'chatgpt',
        url: 'https://www.reddit.com/r/saas/comments/1abc2dxx/o/',
        excerpt: 'Other thread',
      },
      { run_id: 'r3', engine: 'chatgpt', url: `${THREAD}x/`, excerpt: 'Answer three' },
    ];
    const input = await listenBriefInput('u1', 'd1', row({ answers: 2 }) as never, NOW);
    expect(input.answerExcerpts).toEqual(['Answer one', 'Answer three']);
    expect(input.engines).toEqual(['chatgpt', 'perplexity']);
    expect(input.answerCount).toBe(2);
  });

  it('a topic: the posts of its example URLs in order', async () => {
    const a = 'https://www.reddit.com/r/saas/comments/aaa/';
    const b = 'https://x.com/u/status/9';
    posts = [
      { url: b, community: null, title: null, excerpt: 'on x', top_comments: null },
      { url: a, community: 'saas', title: 'A', excerpt: 'on reddit', top_comments: [] },
    ];
    const input = await listenBriefInput(
      'u1',
      'd1',
      row({
        kind: 'listen_topic',
        place_key: 'topic:2026-12-14:1',
        example_urls: [a, b],
        title: 'T',
        note: 'Which CRM?',
      }) as never,
      NOW,
    );
    expect(input.kind).toBe('listen_topic');
    expect(input.posts!.map((p) => p.url)).toEqual([a, b]);
    expect(input.note).toBe('Which CRM?');
    expect(input.answerExcerpts).toEqual([]);
  });
});
