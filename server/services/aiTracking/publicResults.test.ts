import { describe, expect, it } from 'vitest';
import type { AiVisibilityOverview, ProfileView, WeekView } from '@shared/aiVisibilityTypes';
import { toVisibilityResults } from './publicResults';

const week: WeekView = {
  weekStart: '2026-12-28',
  answers: 300,
  mentionedPct: 34,
  citedPct: 12,
  lowPct: 28,
  highPct: 40,
  runDays: 2,
  engines: [],
  branded: null,
};

const overview = (over: Partial<AiVisibilityOverview> = {}): AiVisibilityOverview => ({
  state: 'active',
  capacity: 'ok',
  nextCheck: '2027-01-01',
  latestWeek: week,
  series: [week],
  markers: [
    {
      date: '2026-12-10',
      fixes: [
        { findingId: 'f1', ruleId: 'schema', primaryUrl: 'https://example.com/secret' },
        { findingId: 'f2', ruleId: 'schema', primaryUrl: null },
        { findingId: 'f3', ruleId: 'robots', primaryUrl: null },
      ],
    },
  ],
  promptChanges: ['2026-12-20'],
  topSources: [{ host: 'example.org', count: 4 }],
  searchConsoleAvailable: true,
  progress: null,
  startLimit: null,
  ...over,
});

const profile: ProfileView = {
  brandNames: ['Example'],
  country: 'US',
  language: 'en',
  prompts: [
    {
      id: 'p1',
      text: 'Best example tools',
      searchQuery: 'example tools',
      group: 'best',
      branded: false,
      source: 'llm',
      latest: {
        chatgpt: { runId: 'r1', runDate: '2026-12-28', result: 'named' },
        aioverview: null,
        aimode: null,
        gemini: null,
      },
    },
  ],
};

describe('toVisibilityResults', () => {
  it('has no field about cost, capacity or runs', () => {
    const out = toVisibilityResults(overview(), profile, true);
    expect(Object.keys(out).sort()).toEqual([
      'fixes',
      'latestWeek',
      'nextCheck',
      'promptChanges',
      'prompts',
      'series',
      'state',
      'topSources',
      'waitingFor',
    ]);
    expect(JSON.stringify(out)).not.toMatch(
      /runId|findingId|capacity|startLimit|searchQuery|primaryUrl|searchConsole/,
    );
  });

  it('keeps the numbers, the prompts and each fixed rule of a day once', () => {
    const out = toVisibilityResults(overview(), profile, true);
    expect(out.latestWeek).toEqual(week);
    expect(out.fixes).toEqual([{ date: '2026-12-10', ruleIds: ['schema', 'robots'] }]);
    expect(out.prompts).toEqual([
      {
        text: 'Best example tools',
        group: 'best',
        branded: false,
        latest: {
          chatgpt: { date: '2026-12-28', result: 'named' },
          aioverview: null,
          aimode: null,
          gemini: null,
        },
      },
    ]);
  });

  const startLimit = { limit: 5, nextStart: '2027-01-09' };
  it.each([
    ['nothing, with a planned check', overview(), true, null],
    ['nothing, when it is not set up', overview({ state: 'not_set_up' }), false, null],
    ['the verification first', overview({ state: 'draft', startLimit }), false, 'verification'],
    ['the start limit', overview({ state: 'draft', startLimit }), true, 'start_limit'],
    ['the start', overview({ state: 'draft' }), true, 'start'],
    [
      'the start without capacity',
      overview({ state: 'draft', capacity: 'waiting' }),
      true,
      'start',
    ],
    ['a delayed check', overview({ capacity: 'delayed' }), true, 'delayed'],
    ['a paused tracking', overview({ state: 'paused', capacity: 'delayed' }), true, 'delayed'],
  ] as const)('waits for %s', (_name, input, verified, waitingFor) => {
    expect(toVisibilityResults(input, profile, verified).waitingFor).toBe(waitingFor);
  });
});
