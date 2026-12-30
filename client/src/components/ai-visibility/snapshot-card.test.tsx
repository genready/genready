// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SnapshotView } from '@shared/aiVisibilityTypes';
import {
  buttonByName,
  cleanup,
  ok,
  pageText,
  render,
  stubFetch,
  type Reply,
} from '../search-console/test-utils';
import { selfHost } from '@shared/selfHost';
import { apiFailure, BASE, DOMAIN, snapshot } from './test-fixtures';

const trackEvent = vi.fn();
vi.mock('@/lib/analytics', () => ({ trackEvent: (...a: unknown[]) => trackEvent(...a) }));

vi.mock('@shared/selfHost', async (original) => ({
  ...(await original<typeof import('@shared/selfHost')>()),
  selfHost: vi.fn(() => null),
}));

const { SnapshotCard } = await import('./snapshot-card');

async function show(reply: Reply | SnapshotView) {
  stubFetch({ [`${BASE}/snapshot`]: 'body' in reply ? reply : ok(reply) });
  await render(<SnapshotCard domainId={DOMAIN} />);
}

afterEach(() => {
  cleanup();
  vi.mocked(selfHost).mockReturnValue(null);
});

describe('SnapshotCard', () => {
  it('snapshot card shows "Your brand appears in 3 of 20 AI answers"', async () => {
    await show(snapshot());
    expect(pageText()).toContain('Your brand appears in 3 of 20 AI answers');
    expect(pageText()).toContain('ChatGPT3 of 5');
    expect(pageText()).toContain('Gemini0 of 5');
    expect(pageText()).toContain('What is AI readiness?');
    expect(document.querySelector('a[href$="/pricing"]')?.textContent).toBe('See plans');
  });

  it('counts only the answers of the view', async () => {
    await show(snapshot({ answers: 17 }));
    expect(pageText()).toContain('Your brand appears in 3 of 17 AI answers');
  });

  it('sends the upgrade event once', async () => {
    await show(snapshot());
    expect(trackEvent.mock.calls).toEqual([
      ['ai_visibility_upgrade_prompt_seen', { domainId: DOMAIN }],
    ]);
  });

  it.each(['queued', 'running'] as const)(
    '%s shows the queue text and no upgrade',
    async (status) => {
      await show(snapshot({ status, answers: 4 }));
      expect(pageText()).toContain('Your AI snapshot is in the queue');
      expect(pageText()).not.toContain('appears in');
      expect(document.querySelector('a')).toBeNull();
      expect(trackEvent).not.toHaveBeenCalled();
    },
  );

  it('a failed snapshot shows the upgrade prompt and no numbers', async () => {
    await show(snapshot({ status: 'failed', answers: 0, mentioned: 0 }));
    expect(document.querySelector('a[href$="/pricing"]')).not.toBeNull();
    expect(pageText()).not.toContain('AI answers 0');
    expect(pageText()).not.toContain('appears in');
    expect(trackEvent).toHaveBeenCalledTimes(1);
  });

  it('not_eligible says why, and what to do', async () => {
    await show(snapshot({ status: 'not_eligible' }));
    expect(pageText()).toContain('This site has no AI snapshot');
    expect(pageText()).toContain('Each account gets one snapshot');
    expect(document.querySelector('a[href$="/pricing"]')?.textContent).toBe('See plans');
    expect(trackEvent).toHaveBeenCalledTimes(1);
  });

  it('not_eligible on a self-hosted copy has no upgrade text', async () => {
    vi.mocked(selfHost).mockReturnValue({ address: 'http://localhost', turnstileSiteKey: null });
    await show(snapshot({ status: 'not_eligible' }));
    expect(pageText()).toContain('This site has no AI snapshot');
    expect(pageText()).not.toMatch(/paid|plans/i);
  });

  it('says that it loads', async () => {
    vi.stubGlobal('fetch', () => new Promise(() => undefined));
    await render(<SnapshotCard domainId={DOMAIN} />);
    expect(pageText()).toBe('Loading AI visibility...');
  });

  it('hides on AI_TRACKING_DISABLED, and offers a retry on another error', async () => {
    await show(apiFailure(404, 'AI_TRACKING_DISABLED'));
    expect(pageText()).toBe('');
    cleanup();
    await show(apiFailure(503, 'SERVICE_UNAVAILABLE'));
    expect(pageText()).toContain('Could not load AI visibility.');
    expect(buttonByName('Try again')).toBeDefined();
  });
});
