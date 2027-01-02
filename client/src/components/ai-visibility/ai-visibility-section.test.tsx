// @vitest-environment jsdom
import { cloneElement, type ReactElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  buttonByName,
  cleanup,
  click,
  notFound,
  ok,
  pageText,
  planRequired,
  render,
  requestedPaths,
  stubFetch,
  type Routes,
} from '../search-console/test-utils';
import {
  apiFailure,
  BASE,
  DOMAIN,
  notSetUp,
  overview,
  profile,
  promptRow,
  RUN_ID,
  snapshot,
  thisWeek,
  week,
  briefSummary,
  gapList,
  BRIEF_ID,
  briefView,
  gapPlace,
} from './test-fixtures';

vi.mock('recharts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('recharts')>()),
  ResponsiveContainer: ({ children }: { children: ReactElement }) =>
    cloneElement(children, { width: 800, height: 240 } as never),
}));
interface Auth {
  user: { plan: string } | null;
  isAdmin: boolean;
  isLoading: boolean;
}
const auth: Auth = { user: { plan: 'pro' }, isAdmin: false, isLoading: false };
const trackEvent = vi.fn();
vi.mock('@/hooks/use-auth', () => ({ useAuth: () => auth }));
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast: vi.fn() }) }));
vi.mock('@/lib/analytics', () => ({ trackEvent: (...a: unknown[]) => trackEvent(...a) }));

const { AiVisibilitySection } = await import('./ai-visibility-section');

async function show(routes: Routes, verified = true) {
  const mock = stubFetch(routes);
  await render(
    <AiVisibilitySection domainId={DOMAIN} hostname="example.com" verified={verified} />,
  );
  return mock;
}
const paid = (data = overview(), view = profile()): Routes => ({
  [BASE]: ok(data),
  [`${BASE}/prompts`]: ok(view),
});

afterEach(() => {
  cleanup();
  Object.assign(auth, { user: { plan: 'pro' }, isAdmin: false, isLoading: false });
});

describe('AiVisibilitySection: who sees what', () => {
  it('hides the section on AI_TRACKING_DISABLED', async () => {
    await show({ [BASE]: apiFailure(404, 'AI_TRACKING_DISABLED') });
    expect(pageText()).toBe('');
  });

  it('hides the section on a server without a vendor key', async () => {
    await show({ [BASE]: notFound });
    expect(pageText()).toBe('');
  });

  it('a paid user never calls the snapshot route', async () => {
    const mock = await show(paid());
    expect(requestedPaths(mock).sort()).toEqual(
      [`${BASE}/gaps`, `${BASE}/prompts`, `${BASE}?range=12w`].sort(),
    );
  });

  it('a free user calls only the snapshot route', async () => {
    auth.user = { plan: 'free' };
    const mock = await show({ [`${BASE}/snapshot`]: ok(snapshot()) });
    expect(requestedPaths(mock)).toEqual([`${BASE}/snapshot`]);
  });

  it('calls no route while the plan is not known yet', async () => {
    Object.assign(auth, { user: undefined, isLoading: true });
    const mock = await show({});
    expect(requestedPaths(mock)).toEqual([]);
    expect(pageText()).toBe('');
  });

  it('shows the upgrade prompt when the plan ended in the meantime', async () => {
    const mock = await show({ [BASE]: planRequired });
    expect(document.querySelector('a[href$="/pricing"]')).not.toBeNull();
    expect(requestedPaths(mock)).not.toContain(`${BASE}/snapshot`);
  });
});

describe('AiVisibilitySection: before the first numbers', () => {
  it('shows "Set up tracking" for a paid domain that is not set up', async () => {
    const mock = await show(paid(notSetUp()));
    expect(buttonByName('Set up tracking')?.disabled).toBe(false);
    expect(requestedPaths(mock)).not.toContain(`${BASE}/prompts`);
    await click(buttonByName('Set up tracking'));
    expect(document.querySelector('[role="dialog"]')).not.toBeNull();
  });

  it('disables setup with "Verify this site to track it" on an unverified domain', async () => {
    await show(paid(notSetUp()), false);
    const button = buttonByName('Set up tracking');
    expect(button?.disabled).toBe(true);
    const reason = document.getElementById(button?.getAttribute('aria-describedby') ?? '');
    expect(reason?.textContent).toBe('Verify this site to track it');
  });

  it('a reviewed draft waits for capacity', async () => {
    await show(paid(notSetUp({ state: 'draft', capacity: 'waiting' })));
    expect(pageText()).toContain('Tracking starts when capacity is available');
    expect(buttonByName('Edit prompts')).toBeDefined();
  });

  it('a reviewed draft at the start limit says when it starts', async () => {
    const startLimit = { limit: 5, nextStart: '2027-01-02' };
    await show(paid(notSetUp({ state: 'draft', capacity: 'waiting', startLimit })));
    expect(pageText()).toContain(
      'Your plan starts tracking on up to 5 new sites in 30 days. This site starts on 2 Jan.',
    );
    expect(pageText()).not.toContain('capacity');
  });

  it('a reviewed draft with capacity starts in minutes', async () => {
    await show(paid(notSetUp({ state: 'draft' })));
    expect(pageText()).toContain('Tracking starts in about 2 minutes.');
  });

  it('a reviewed draft of an unverified domain asks for the verification', async () => {
    await show(paid(notSetUp({ state: 'draft' })), false);
    expect(pageText()).toContain('Verify this site to track it');
    expect(pageText()).not.toContain('2 minutes');
  });

  it('the first day shows that the answers arrive soon, and the prompts with "Waiting"', async () => {
    const data = overview({ latestWeek: null, series: [], topSources: [] });
    await show(paid(data, profile([promptRow(1, { chatgpt: 'pending' })])));
    expect(pageText()).toContain('The first answers arrive soon.');
    expect(pageText()).toContain('How do I check page 1?');
    expect(pageText().match(/Waiting/g)).toHaveLength(4);
    expect(pageText()).not.toContain('Named in');
  });
});

describe('AiVisibilitySection: the progress of a run day', () => {
  const progress = (eta: object, done = 69) => ({ done, total: 96, eta }) as never;

  it('shows how many answers are in and the time left, in place of "arrive soon"', async () => {
    const data = overview({
      latestWeek: null,
      series: [],
      topSources: [],
      progress: progress({ kind: 'minutes', minutes: 8 }),
    });
    await show(paid(data));
    expect(pageText()).toContain(
      '69 of 96 answers are in. About 8 minutes left. You can close this page.',
    );
    expect(pageText()).not.toContain('arrive soon');
  });

  it('shows the progress also above the numbers of a week', async () => {
    await show(paid(overview({ progress: progress({ kind: 'range', low: 10, high: 35 }, 0) })));
    expect(pageText()).toContain('0 of 96 answers are in. About 10 to 35 minutes left.');
    expect(pageText()).toContain('Named in 34% of AI answers');
  });

  it('gives no time when the answers do not move', async () => {
    const data = overview({
      latestWeek: null,
      series: [],
      progress: progress({ kind: 'none' }, 9),
    });
    await show(paid(data));
    expect(pageText()).toContain('9 of 96 answers are in. The other answers are delayed.');
    expect(pageText()).not.toMatch(/minutes? left/);
  });
});

describe('AiVisibilitySection: the first day with a delay', () => {
  it('does not promise the first answers when the checks are delayed', async () => {
    const data = overview({ latestWeek: null, series: [], topSources: [], capacity: 'delayed' });
    await show(paid(data));
    expect(pageText()).toContain('Next check delayed');
    expect(pageText()).not.toContain('arrive soon');
  });
});

describe('AiVisibilitySection: the numbers', () => {
  it('shows "Named in 34% of AI answers (28-40%)" and "from 300 answers this week"', async () => {
    await show(paid());
    expect(pageText()).toContain('Named in 34% of AI answers (28-40%)');
    expect(pageText()).toContain('from 300 answers this week');
    expect(pageText()).toContain('Cited in 21%');
    expect(pageText()).toContain('named in 92% of 48 answers');
    expect(pageText()).toContain('Next check: Wednesday');
  });

  it('names the week when the newest numbers are older', async () => {
    await show(paid(overview({ latestWeek: week('2026-01-05') })));
    expect(pageText()).toContain('from 300 answers in the week of 5 Jan 2026');
  });

  it('a week with few answers still shows its range', async () => {
    const few = week(thisWeek(), { answers: 3, lowPct: 0, highPct: 100 });
    await show(paid(overview({ latestWeek: few })));
    expect(pageText()).toContain('(0-100%)');
    expect(pageText()).toContain('from 3 answers this week');
  });

  it('shows "-" for a percentage that is not known', async () => {
    const empty = week(thisWeek(), {
      answers: 0,
      mentionedPct: null,
      citedPct: null,
      lowPct: null,
      highPct: null,
      branded: null,
    });
    await show(paid(overview({ latestWeek: empty })));
    expect(pageText()).toContain('Named in - of AI answers');
    expect(pageText()).not.toContain('null');
    expect(pageText()).not.toContain('NaN');
  });

  it('shows "Next check delayed" when capacity is delayed', async () => {
    await show(paid(overview({ capacity: 'delayed' })));
    expect(pageText()).toContain('Next check delayed');
    expect(pageText()).not.toContain('Wednesday');
  });

  it('lists the most cited sites and marks the own one', async () => {
    await show(paid());
    const rows = [...document.querySelectorAll('[data-testid="aiv-source"]')].map(
      (e) => e.textContent,
    );
    expect(rows[0]).toContain('competitor.com');
    expect(rows[0]).not.toContain('Your site');
    expect(rows[1]).toContain('Your site');
  });

  it('a failed overview query shows the retry text', async () => {
    const mock = await show({ [BASE]: apiFailure(503, 'SERVICE_UNAVAILABLE') });
    expect(pageText()).toContain('Could not load AI visibility.');
    const before = requestedPaths(mock).length;
    await click(buttonByName('Try again'));
    expect(requestedPaths(mock).length).toBe(before + 1);
  });
});

describe('AiVisibilitySection: prompts and answers', () => {
  const results = promptRow(1, {
    chatgpt: 'named_cited',
    aioverview: 'no_aio',
    aimode: 'not_named',
    gemini: 'failed',
  });
  const open = async (answer: Record<string, unknown>) => {
    await show({
      ...paid(overview(), profile([results])),
      [`${BASE}/answers/${RUN_ID}`]: ok({
        runId: RUN_ID,
        engine: 'chatgpt',
        runDate: '2026-12-14',
        prompt: results.text,
        text: null,
        sources: [],
        ...answer,
      }),
    });
    await click(buttonByName(/^ChatGPT: Named and cited/));
  };

  it('writes each result as text, and only a result with an answer is a button', async () => {
    await show(paid(overview(), profile([results])));
    const cells = [...document.querySelectorAll('[data-testid="aiv-result"]')];
    expect(cells.map((c) => c.textContent)).toEqual([
      'Named and cited',
      'No AI Overview',
      'Not named',
      'Failed',
    ]);
    expect(cells.map((c) => c.tagName)).toEqual(['BUTTON', 'BUTTON', 'BUTTON', 'SPAN']);
  });

  it('shows "Answer text kept for 90 days" for a null text', async () => {
    await open({ text: null });
    expect(pageText()).toContain('Answer text kept for 90 days');
  });

  it('shows an answer as plain text and links only http and https sources', async () => {
    await open({
      text: 'Use <img src=x onerror=alert(1)> **Example**',
      sources: [
        { position: 1, url: 'https://example.com/a', label: 'Example' },
        { position: 2, url: 'javascript:alert(1)', label: 'Bad' },
      ],
    });
    const dialog = document.querySelector('[role="dialog"]')!;
    expect(dialog.textContent).toContain('Use <img src=x onerror=alert(1)> **Example**');
    expect(dialog.querySelector('img')).toBeNull();
    const links = [...dialog.querySelectorAll('a')];
    expect(links.map((a) => a.getAttribute('href'))).toEqual(['https://example.com/a']);
    expect(links[0].getAttribute('rel')).toBe('noopener noreferrer nofollow');
    expect(links[0].getAttribute('target')).toBe('_blank');
    expect(dialog.textContent).toContain('Bad');
  });

  it('gives the focus back to the result that opened the answer', async () => {
    await show({ ...paid(overview(), profile([results])) });
    const opener = buttonByName(/^ChatGPT: Named and cited/)!;
    opener.focus();
    await click(opener);
    expect(document.activeElement).not.toBe(opener);
    await click(buttonByName('Close'));
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(document.activeElement).toBe(opener);
  });

  it('gives the focus back to "Edit prompts" when the dialog closes', async () => {
    await show(paid());
    const opener = buttonByName('Edit prompts');
    opener?.focus();
    await click(opener);
    expect(document.activeElement).not.toBe(opener);
    await click(buttonByName('Cancel'));
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(document.activeElement).toBe(opener);
  });

  it('shows 10 prompts first, and the rest on request', async () => {
    const rows = Array.from({ length: 25 }, (_, i) => promptRow(i + 1, { chatgpt: 'named' }));
    await show(paid(overview(), profile(rows)));
    const count = () => document.querySelectorAll('[data-testid="aiv-prompt"]').length;
    expect(count()).toBe(10);
    await click(buttonByName('Show all 25 prompts'));
    expect(count()).toBe(25);
  });

  it('a failed prompts query keeps the numbers and offers a retry', async () => {
    await show({
      [BASE]: ok(overview()),
      [`${BASE}/prompts`]: apiFailure(503, 'SERVICE_UNAVAILABLE'),
    });
    expect(pageText()).toContain('Named in 34% of AI answers');
    expect(pageText()).toContain('Could not load AI visibility.');
    expect(buttonByName('Try again')).toBeDefined();
  });
});

describe('AiVisibilitySection: where to add your site', () => {
  it('shows the gap list of an active site', async () => {
    await show({ ...paid(), [`${BASE}/gaps`]: ok(gapList()) });
    expect(pageText()).toContain('Where to add your site');
    expect(pageText()).toContain('The best AI tools');
  });

  it('shows the gap list and the briefs of a paused site', async () => {
    await show({
      ...paid(overview({ state: 'paused' })),
      [`${BASE}/gaps`]: ok(gapList({ briefs: [briefSummary()] })),
    });
    expect(pageText()).toContain('Where to add your site');
    expect(pageText()).toContain('Your plans');
  });

  it('asks for no gap list before the tracking is active', async () => {
    const mock = await show({ [BASE]: ok(notSetUp()) });
    expect(requestedPaths(mock)).not.toContain(`${BASE}/gaps`);
    expect(pageText()).not.toContain('Where to add your site');
    cleanup();
    const draftMock = await show(paid(overview({ state: 'draft', latestWeek: null, series: [] })));
    expect(requestedPaths(draftMock)).not.toContain(`${BASE}/gaps`);
  });

  it('hides the list on a 404 and keeps the rest of the section', async () => {
    await show(paid());
    expect(pageText()).not.toContain('Where to add your site');
    expect(pageText()).toContain('Week by week');
  });
});

describe('AiVisibilitySection: the hand-off of a plan', () => {
  afterEach(() => Reflect.deleteProperty(navigator, 'clipboard'));

  it('gives the host of the site and the brand names of the profile to the prompt', async () => {
    const writeText = vi.fn(async (_text: string) => {});
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    const place = gapPlace({ brief: { id: BRIEF_ID, status: 'open' } });
    await show({
      ...paid(),
      [`${BASE}/gaps`]: ok(gapList({ places: [place] })),
      [`${BASE}/briefs/${BRIEF_ID}`]: ok(briefView()),
    });

    await click(buttonByName('Open the pitch email'));
    await click(buttonByName('Copy as prompt'));

    expect(writeText).toHaveBeenCalledTimes(1);
    expect(writeText.mock.calls[0][0].split('\n')[0]).toBe(
      'I need your help with one task for my site example.com (brand: Example).',
    );
    expect(trackEvent).toHaveBeenCalledWith('plan_handoff', {
      domainId: DOMAIN,
      kind: 'article',
      action: 'copy_prompt',
    });
  });
});
