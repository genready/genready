// @vitest-environment jsdom
import { act, cloneElement, type ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { focusManager } from '@tanstack/react-query';
import type { AiVisibilityOverview, ProfileView } from '@shared/aiVisibilityTypes';
import {
  buttonByName,
  cleanup,
  click,
  ok,
  pageText,
  render,
  requestedPaths,
  settle,
  stubFetch,
  type Routes,
} from '../search-console/test-utils';
import {
  apiFailure,
  BASE,
  COUNTRIES,
  DOMAIN,
  notSetUp,
  overview,
  profile,
  promptRow,
  thisWeek,
  week,
} from './test-fixtures';

vi.mock('recharts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('recharts')>()),
  ResponsiveContainer: ({ children }: { children: ReactElement }) =>
    cloneElement(children, { width: 800, height: 240 } as never),
}));
const auth = { user: { plan: 'pro' }, isAdmin: false, isLoading: false };
vi.mock('@/hooks/use-auth', () => ({ useAuth: () => auth }));
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast: vi.fn() }) }));
vi.mock('@/lib/analytics', () => ({ trackEvent: vi.fn() }));

const { AiVisibilitySection } = await import('./ai-visibility-section');

const PROMPTS = `${BASE}/prompts`;
const MINUTE = 60_000;

/** The server, and the requests it got. `set` changes what it answers from now on. */
async function show(data: AiVisibilityOverview, view: ProfileView) {
  const routes: Routes = { [BASE]: ok(data), [PROMPTS]: ok(view), [COUNTRIES]: ok(['BG']) };
  const mock = stubFetch(routes);
  await render(<AiVisibilitySection domainId={DOMAIN} hostname="example.com" verified />);
  const count = (path: string) => requestedPaths(mock).filter((p) => p === path).length;
  return {
    set: (next: Routes) => Object.assign(routes, next),
    overviews: (range = '12w') => count(`${BASE}?range=${range}`),
    profiles: () => count(PROMPTS),
    total: () => requestedPaths(mock).length,
  };
}
async function minutes(n: number) {
  for (let i = 0; i < n; i++) {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(MINUTE);
    });
    await settle();
  }
}

const weekOf = (answers: number) => {
  const latest = week(thisWeek(), { answers });
  return overview({ latestWeek: latest, series: [latest] });
};
const open = profile([promptRow(1, { chatgpt: 'named', gemini: 'pending' })]);
const closed = profile([promptRow(1, { chatgpt: 'named', gemini: 'cited' })]);
const noWeek = (over: Partial<AiVisibilityOverview> = {}) =>
  overview({ latestWeek: null, series: [], topSources: [], ...over });

// The time also goes on by itself, so that settle() of the test utils works.
beforeEach(() => vi.useFakeTimers({ shouldAdvanceTime: true }));
afterEach(() => {
  cleanup();
  focusManager.setFocused(undefined);
  vi.useRealTimers();
});

describe('AiVisibilitySection: polling while answers arrive', () => {
  it('follows the partial week while a run is open, then loads the final week once', async () => {
    const server = await show(weekOf(40), open);
    expect(pageText()).toContain('from 40 answers this week');
    server.set({ [BASE]: ok(weekOf(70)) });
    await minutes(1);
    expect(pageText()).toContain('from 70 answers this week');
    expect(server.overviews()).toBe(2);
    expect(server.profiles()).toBe(2);

    // The last run ends. The server writes the week a moment after the answers.
    server.set({ [PROMPTS]: ok(closed) });
    await minutes(1);
    const before = server.overviews();
    server.set({ [BASE]: ok(weekOf(100)) });
    await minutes(1);
    expect(server.overviews()).toBe(before + 1);
    expect(pageText()).toContain('from 100 answers this week');

    const total = server.total();
    await minutes(10);
    expect(server.total()).toBe(total);
  });

  it('stays under the limit of the server, also with another range in the chart', async () => {
    const server = await show(weekOf(40), open);
    await click(buttonByName('6 months'));
    const before = {
      week: server.overviews(),
      range: server.overviews('6m'),
      p: server.profiles(),
    };
    await minutes(15);
    expect(before.range).toBe(1);
    for (const polls of [
      server.overviews() - before.week,
      server.overviews('6m') - before.range,
      server.profiles() - before.p,
    ]) {
      expect(polls).toBeGreaterThanOrEqual(14);
      expect(polls).toBeLessThanOrEqual(16);
    }
  });

  it('shows the first week when it comes, also when the prompts do not load', async () => {
    const server = await show(noWeek(), open);
    server.set({ [PROMPTS]: apiFailure(503, 'SERVICE_UNAVAILABLE'), [BASE]: ok(weekOf(12)) });
    await minutes(1);
    expect(pageText()).toContain('from 12 answers this week');
  });

  it('does not poll when nothing is open', async () => {
    const withWeek = await show(weekOf(100), closed);
    await minutes(5);
    // The overview, the prompts and the gap list, once each.
    expect(withWeek.total()).toBe(3);
    cleanup();
    const allFailed = await show(noWeek(), profile([promptRow(1, { chatgpt: 'failed' })]));
    const total = allFailed.total();
    await minutes(5);
    expect(allFailed.total()).toBe(total);
  });

  it('follows the progress of a run day, also before the prompts show an open run', async () => {
    const progress = { done: 9, total: 96, eta: { kind: 'minutes', minutes: 20 } } as const;
    const server = await show(noWeek({ progress }), closed);
    const first = server.overviews();
    server.set({ [BASE]: ok(noWeek({ progress: { ...progress, done: 30 } })) });
    await minutes(1);
    expect(server.overviews()).toBe(first + 1);
    expect(pageText()).toContain('30 of 96 answers are in.');
  });

  it('does not poll while the page is hidden', async () => {
    const server = await show(weekOf(40), open);
    focusManager.setFocused(false);
    const total = server.total();
    await minutes(5);
    expect(server.total()).toBe(total);
    focusManager.setFocused(true);
    await minutes(1);
    expect(server.total()).toBeGreaterThan(total);
  });
});

describe('AiVisibilitySection: a draft that waits', () => {
  it.each(['waiting', 'ok'] as const)(
    'with capacity %s it polls once a minute until the tracking starts',
    async (capacity) => {
      const never = profile([promptRow(1)]);
      const server = await show(notSetUp({ state: 'draft', capacity }), never);
      // Puts the prompts of the draft in the cache.
      await click(buttonByName('Edit prompts'));
      await click(buttonByName('Cancel'));
      await minutes(2);
      expect(server.overviews()).toBe(3);
      const profiles = server.profiles();

      server.set({ [BASE]: ok(noWeek()), [PROMPTS]: ok(open) });
      await minutes(1);
      expect(pageText()).not.toContain('Tracking starts');
      expect(server.profiles()).toBe(profiles + 1);
      const cells = [...document.querySelectorAll('[data-testid="aiv-result"]')];
      expect(cells.map((c) => c.textContent)).toContain('Named');
    },
  );
});
