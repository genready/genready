/** Data and input helpers for the AI visibility tests. Imported by the *.test.tsx files only. */
import { act } from 'react';
import { AI_ENGINES, type AiEngine } from '@shared/aiTracking';
import type {
  AiVisibilityOverview,
  ProfileView,
  PromptRow,
  RunResult,
  SetupDraft,
  SnapshotView,
  WeekView,
} from '@shared/aiVisibilityTypes';
import type {
  BriefContent,
  BriefSummary,
  BriefView,
  GapList,
  GapPlace,
  ProveView,
} from '@shared/aiGapTypes';
import { mondayOf } from '@/lib/ai-visibility';
import { settle, type Reply, type Routes } from '../search-console/test-utils';

export const DOMAIN = '33333333-3333-4333-8333-333333333333';
export const BASE = `/api/domains/${DOMAIN}/ai-visibility`;
export const RUN_ID = '55555555-5555-4555-8555-555555555555';
export const COUNTRIES = '/api/ai-visibility/countries';
export const csrf: Routes = { '/api/csrf-token': { body: { csrfToken: 'token' } } };

export function apiFailure(status: number, code: string, message = 'A server message.'): Reply {
  return { status, body: { error: { code, message }, meta: {} } };
}

export function week(weekStart: string, over: Partial<WeekView> = {}): WeekView {
  return {
    weekStart,
    answers: 300,
    mentionedPct: 34.2,
    citedPct: 21.4,
    lowPct: 28,
    highPct: 40,
    runDays: 3,
    engines: AI_ENGINES.map((engine) => ({
      engine,
      answers: 75,
      mentionedPct: 34,
      citedPct: 21,
      aioPresentPct: engine === 'aioverview' ? 62 : null,
    })),
    branded: { answers: 48, mentionedPct: 92 },
    ...over,
  };
}

export const thisWeek = (): string => mondayOf(new Date());

export function overview(over: Partial<AiVisibilityOverview> = {}): AiVisibilityOverview {
  const latest = week(thisWeek());
  return {
    state: 'active',
    capacity: 'ok',
    nextCheck: '2026-12-16',
    latestWeek: latest,
    series: [latest],
    markers: [],
    promptChanges: [],
    topSources: [
      { host: 'competitor.com', count: 80 },
      { host: 'blog.example.com', count: 12 },
    ],
    searchConsoleAvailable: false,
    progress: null,
    startLimit: null,
    ...over,
  };
}

export const notSetUp = (over: Partial<AiVisibilityOverview> = {}): AiVisibilityOverview =>
  overview({
    state: 'not_set_up',
    nextCheck: null,
    latestWeek: null,
    series: [],
    topSources: [],
    ...over,
  });

const id = (n: number) => `44444444-4444-4444-8444-${String(n).padStart(12, '0')}`;

export function promptRow(
  n: number,
  results: Partial<Record<AiEngine, RunResult>> = {},
  over: Partial<PromptRow> = {},
): PromptRow {
  const latestOn = (engine: AiEngine) => {
    const result = results[engine];
    return result ? { runId: RUN_ID, runDate: '2026-12-14', result } : null;
  };
  return {
    id: id(n),
    text: `How do I check page ${n}?`,
    searchQuery: `check page ${n}`,
    group: 'problem',
    branded: false,
    source: 'site_content',
    latest: {
      chatgpt: latestOn('chatgpt'),
      aioverview: latestOn('aioverview'),
      aimode: latestOn('aimode'),
      gemini: latestOn('gemini'),
    },
    ...over,
  };
}

export function profile(prompts: PromptRow[] = [promptRow(1), promptRow(2)]): ProfileView {
  return { brandNames: ['Example'], country: 'BG', language: 'en', prompts };
}

export function draft(count: number): SetupDraft {
  return {
    brandNames: ['Example', 'example.com'],
    language: 'en',
    country: 'BG',
    prompts: Array.from({ length: count }, (_, i) => ({
      text: `Suggested question ${i + 1}?`,
      searchQuery: `suggested ${i + 1}`,
      group: i % 2 ? 'best' : 'topic',
      branded: false,
      source: 'llm' as const,
    })),
  };
}

export function snapshot(over: Partial<SnapshotView> = {}): SnapshotView {
  return {
    status: 'done',
    answers: 20,
    mentioned: 3,
    engines: AI_ENGINES.map((engine, i) => ({ engine, answers: 5, mentioned: i === 0 ? 3 : 0 })),
    prompts: ['What is AI readiness?', 'Best AI readiness tools?'],
    ...over,
  };
}

/** Types into a React input, textarea or select. */
export async function setValue(el: Element | null | undefined, value: string): Promise<void> {
  if (!el) throw new Error('field not found');
  const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value')!.set!;
  await act(async () => {
    setter.call(el, value);
    el.dispatchEvent(
      new Event(el instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }),
    );
  });
  await settle();
}

/** The field of a visible label. */
export function field(label: string): HTMLInputElement {
  const found = [...document.querySelectorAll('label')].find(
    (l) => l.textContent?.replace(/\s+/g, ' ').trim() === label,
  );
  const el = found && document.getElementById(found.htmlFor);
  if (!el) throw new Error(`no field with the label "${label}"`);
  return el as HTMLInputElement;
}

/** The JSON bodies that fetch got for one path, in order. */
export function sentBodies(
  mock: { mock: { calls: [RequestInfo | URL, RequestInit?][] } },
  path: string,
): unknown[] {
  return mock.mock.calls
    .filter(([input, init]) => String(input).endsWith(path) && init?.body)
    .map(([, init]) => JSON.parse(String(init?.body)));
}

// --- Phase 3b: the gap list and the briefs -------------------------------------------

export const BRIEF_ID = '66666666-6666-4666-8666-666666666666';

export function gapPlace(over: Partial<GapPlace> = {}): GapPlace {
  return {
    placeKey: 'https://zapier.com/blog/best-ai-tools',
    kind: 'article',
    rank: 1,
    title: 'The best AI tools',
    host: 'zapier.com',
    url: 'https://zapier.com/blog/best-ai-tools',
    answers: 7,
    prompts: ['best ai tools', 'ai tools for teams'],
    examples: [],
    brief: null,
    note: null,
    listen: null,
    ...over,
  };
}

export function gapList(over: Partial<GapList> = {}): GapList {
  return {
    weekStart: '2026-12-14',
    builtAt: '2026-12-14T04:00:00Z',
    places: [gapPlace()],
    briefsLeft: 3,
    monthLabel: 'December',
    briefs: [],
    ...over,
  };
}

export function briefSummary(over: Partial<BriefSummary> = {}): BriefSummary {
  return {
    id: BRIEF_ID,
    placeKey: 'https://zapier.com/blog/best-ai-tools',
    kind: 'article',
    title: 'The best AI tools',
    host: 'zapier.com',
    status: 'done',
    createdAt: '2026-12-10T08:00:00Z',
    doneAt: '2026-12-12T08:00:00Z',
    ...over,
  };
}

export const articleContent: BriefContent = {
  kind: 'article',
  summary: 'A list of tools by Zapier.',
  whyItMatters: 'It is cited in 7 answers.',
  listsNow: ['Tool A', 'Tool B'],
  offer: ['Your benchmark data'],
  pitch: { subject: 'A fact for your list', body: 'Hello Sam,\nYour page lists 9 tools.' },
};

export const platformContent: BriefContent = {
  kind: 'platform',
  summary: 'Videos that explain AI tools.',
  whyItMatters: 'YouTube is cited in 39 answers.',
  ideas: [1, 2, 3].map((n) => ({ title: `Idea ${n}`, points: [`Point ${n}a`, `Point ${n}b`] })),
};

export const ownSiteContent: BriefContent = {
  kind: 'own_site',
  summary: 'A how-to page.',
  whyItMatters: 'Others answer it.',
  questions: ['How do I start?'],
  coveredByOthers: ['Pricing table'],
  outline: ['Intro', 'Steps'],
};

export const listenThreadContent: BriefContent = {
  kind: 'listen_thread',
  summary: 'The poster asks how to see AI answers.',
  missing: ['Nobody names a free tool'],
  points: ['Start with 10 questions your buyers ask.', 'Check the answers once a week.'],
  rulesUrl: 'https://www.reddit.com/r/saas/about/rules',
  norms: [
    'Answer the question first.',
    'Say that you work for the brand.',
    'No link to your site.',
  ],
};

export const listenTopicContent: BriefContent = {
  kind: 'listen_topic',
  summary: 'People ask how to pick a tracker.',
  whyItMatters: 'Four posts this week ask it.',
  questions: ['Which tracker is cheapest?'],
  outline: ['The short answer', 'A comparison table'],
};

/** A thread card of Listen: the post of r/saas, 3 days old. */
export function listenThread(over: Partial<GapPlace> = {}): GapPlace {
  return gapPlace({
    placeKey: 'https://www.reddit.com/r/saas/comments/abc123/how_do_i_track_ai/',
    kind: 'listen_thread',
    rank: 1,
    title: 'How do I see if AI names my brand?',
    host: 'reddit.com',
    url: 'https://www.reddit.com/r/saas/comments/abc123/how_do_i_track_ai/',
    answers: 0,
    prompts: ['see ai answers'],
    examples: [
      {
        url: 'https://www.reddit.com/r/saas/comments/abc123/how_do_i_track_ai/',
        title: 'How do I see if AI names my brand?',
      },
    ],
    note: 'Asks for a tool that works for small sites.',
    listen: {
      source: 'reddit',
      community: 'saas',
      postedAt: new Date(Date.now() - 3 * 86_400_000).toISOString(),
    },
    ...over,
  });
}

/** A topic card of Listen: no URL of its own, its posts come as examples. */
export function listenTopic(over: Partial<GapPlace> = {}): GapPlace {
  return gapPlace({
    placeKey: 'topic:2026-12-14:1',
    kind: 'listen_topic',
    rank: 2,
    title: 'Picking an AI citation tracker',
    host: '',
    url: null,
    answers: 0,
    prompts: ['best ai tracker'],
    examples: [{ url: 'https://www.reddit.com/r/seo/comments/zzz999/which_tracker/', title: null }],
    note: 'Which tracker should a small team pick?',
    listen: null,
    ...over,
  });
}

export function prove(over: Partial<ProveView> = {}): ProveView {
  return {
    doneOn: '2026-12-18',
    endsOn: '2027-01-15',
    signal1: { state: 'waiting', checkedOn: null, impressions: null, score: null },
    signal2: {
      before: { answers: 40, mentionedPct: 10, citedPct: 5 },
      after: { answers: 12, mentionedPct: 25, citedPct: 8 },
      placeNamesYou: null,
    },
    ...over,
  };
}

export function briefView(over: Partial<BriefView> = {}): BriefView {
  const content = over.content ?? articleContent;
  return {
    id: BRIEF_ID,
    placeKey:
      content.kind === 'platform' ? 'host:youtube.com' : 'https://zapier.com/blog/best-ai-tools',
    kind: content.kind,
    title: 'The best AI tools',
    prompts: [{ text: 'best ai tools', tracked: true }],
    exampleUrls: [],
    content,
    status: 'open',
    resultUrl: null,
    createdAt: '2026-12-18T10:00:00Z',
    doneAt: null,
    prove: null,
    ...over,
  };
}
