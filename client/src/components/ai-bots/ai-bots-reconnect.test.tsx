// @vitest-environment jsdom
/** The section while the server loads the missed days: after a reconnect, or a plan that came back. */
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AiBotView } from '@shared/aiBotTypes';
import {
  cleanup,
  ok,
  pageText,
  render,
  requestedPaths,
  settle,
  stubFetch,
  type Routes,
} from '../search-console/test-utils';
import { botView, DOMAIN, VIEW } from './test-fixtures';

vi.mock('@/hooks/use-auth', () => ({
  useAuth: () => ({ user: { plan: 'pro1' }, isAdmin: false, account: null }),
}));
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast: vi.fn() }) }));
vi.mock('@/lib/analytics', () => ({ trackEvent: vi.fn() }));

const { AiBotsSection } = await import('./ai-bots-section');

const LINE = 'GenReady is loading the days it missed.';
const old = (over: Partial<AiBotView> = {}) =>
  botView({ outdated: true, range: { start: '2020-09-17', end: '2020-10-14' }, ...over });

async function open(query: string, view: AiBotView) {
  window.history.replaceState(null, '', `/dashboard/domains/${DOMAIN}${query}`);
  const routes: Routes = { [VIEW]: ok(view) };
  const mock = stubFetch(routes);
  await render(
    <AiBotsSection domainId={DOMAIN} hostname="example.com" hasIssues onVerify={() => undefined} />,
  );
  return {
    answer: (next: AiBotView) => void (routes[VIEW] = ok(next)),
    loads: () => requestedPaths(mock).filter((p) => p === VIEW).length,
  };
}

async function seconds(n: number) {
  for (let i = 0; i < n; i += 10) {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_000);
    });
    await settle();
  }
}

// The time also goes on by itself, so that settle() of the test utils works.
beforeEach(() => vi.useFakeTimers({ shouldAdvanceTime: true }));
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('AiBotsSection after a reconnect', () => {
  it('asks every 10 seconds, with a quiet line, until the numbers are up to date', async () => {
    const server = await open('?cf=connected&linked=1', old());
    expect(pageText()).toContain(LINE);
    expect(pageText().indexOf(LINE)).toBeLessThan(pageText().indexOf('ChatGPT 90'));
    expect(document.querySelector('[role="status"]')?.textContent).not.toContain(LINE);
    await seconds(20);
    expect(server.loads()).toBe(3);
    server.answer(botView());
    await seconds(10);
    expect(pageText()).not.toContain(LINE);
    expect(pageText()).toContain('Last 28 days');
    await seconds(60);
    expect(server.loads()).toBe(4);
  });

  it('stops after 3 minutes, and the line goes', async () => {
    const server = await open('?cf=connected&linked=1', old());
    await seconds(170);
    expect(pageText()).toContain(LINE);
    await seconds(20);
    expect(pageText()).not.toContain(LINE);
    expect(pageText()).toContain('28 days up to Oct 14, 2020');
    const loads = server.loads();
    expect(loads).toBeGreaterThanOrEqual(17);
    expect(loads).toBeLessThanOrEqual(19);
    await seconds(120);
    expect(server.loads()).toBe(loads);
  });

  // A plan that came back: the server loads the missed days, but the page cannot know it.
  it.each(['', '?cf=error&reason=denied', '?gsc=connected'])(
    'follows old numbers for 3 minutes without the line, with the address "%s"',
    async (query) => {
      const server = await open(query, old());
      expect(pageText()).not.toContain(LINE);
      await seconds(20);
      expect(server.loads()).toBe(3);
      await seconds(180);
      const loads = server.loads();
      expect(loads).toBeGreaterThanOrEqual(17);
      expect(loads).toBeLessThanOrEqual(19);
      expect(pageText()).not.toContain(LINE);
      await seconds(120);
      expect(server.loads()).toBe(loads);
    },
  );

  it('stops to follow old numbers when they are up to date', async () => {
    const server = await open('', old());
    server.answer(botView());
    await seconds(10);
    expect(pageText()).toContain('Last 28 days');
    await seconds(60);
    expect(server.loads()).toBe(2);
  });

  it.each([{ accessLost: true }, { paused: true }, { syncError: true }])(
    'does not follow old numbers with %o: no load runs',
    async (over) => {
      const server = await open('', old(over));
      await seconds(60);
      expect(server.loads()).toBe(1);
    },
  );

  it('does not promise a load while the access is lost: it was the wrong account', async () => {
    await open('?cf=connected&linked=0', old({ accessLost: true }));
    expect(pageText()).toContain('Cloudflare access ended');
    expect(pageText()).not.toContain(LINE);
  });

  it('says that the update failed in place of the line', async () => {
    await open('?cf=connected&linked=1', old({ syncError: true }));
    expect(pageText()).toContain('The last update from Cloudflare did not work.');
    expect(pageText()).not.toContain(LINE);
  });

  it('does not wait for a paused site: the server loads nothing for it', async () => {
    const server = await open('?cf=connected&linked=1', old({ paused: true }));
    expect(pageText()).toContain('This site is paused');
    expect(pageText()).not.toContain(LINE);
    const loads = server.loads();
    await seconds(60);
    expect(server.loads()).toBe(loads);
  });
});
