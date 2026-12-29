/** An invented invoicing tool. Every number is made up, and the page says so next to it. */
import type { GapPlace } from '@shared/aiGapTypes';
import type { AiEngine } from '@shared/aiTracking';
import type { EngineWeek, WeekView } from '@shared/aiVisibilityTypes';

const engine = (
  name: AiEngine,
  answers: number,
  mentionedPct: number,
  citedPct: number,
  aioPresentPct: number | null = null,
): EngineWeek => ({ engine: name, answers, mentionedPct, citedPct, aioPresentPct });

/** A fixed week, so that the server and the browser write the same line. */
export const SAMPLE_WEEK: WeekView = {
  weekStart: '2026-12-07',
  answers: 270,
  mentionedPct: 18,
  citedPct: 9,
  lowPct: 15,
  highPct: 21,
  runDays: 3,
  engines: [
    engine('chatgpt', 75, 25, 14),
    engine('aioverview', 45, 15, 9, 60),
    engine('aimode', 75, 12, 8),
    engine('gemini', 75, 20, 6),
  ],
  branded: null,
};

const place = (over: Partial<GapPlace> & Pick<GapPlace, 'placeKey' | 'kind' | 'host'>) =>
  ({
    rank: 1,
    title: null,
    url: null,
    answers: 0,
    prompts: [],
    examples: [],
    brief: null,
    note: null,
    listen: null,
    ...over,
  }) satisfies GapPlace;

export const SAMPLE_PLACES: readonly GapPlace[] = [
  place({
    placeKey: 'reddit.com',
    kind: 'platform',
    host: 'reddit.com',
    answers: 31,
    prompts: ['Which invoicing tool is good for freelancers?', 'How do I send recurring invoices?'],
    examples: [
      {
        url: 'https://www.reddit.com/r/freelance/',
        title: 'What do you use to send invoices to clients?',
      },
    ],
  }),
  place({
    placeKey: 'reviews.example.com/invoicing',
    kind: 'article',
    host: 'reviews.example.com',
    url: 'https://reviews.example.com/invoicing',
    title: '10 invoicing tools for small companies',
    answers: 24,
    prompts: ['What are the best invoicing tools for small companies?'],
  }),
  place({
    placeKey: 'other-tool.example.com/late-payments',
    kind: 'own_site',
    host: 'other-tool.example.com',
    url: 'https://other-tool.example.com/late-payments',
    title: 'How to remind a client about a late payment',
    answers: 12,
    prompts: ['How do I ask a client to pay a late invoice?'],
  }),
];
