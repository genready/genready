// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import type { SnapshotOffer, SnapshotOfferState } from '@shared/aiVisibilityTypes';
import {
  buttonByName,
  cleanup,
  click,
  ok,
  pageText,
  render,
  settle,
  stubFetch,
  type Reply,
  type Routes,
} from '../search-console/test-utils';
import { DOMAIN, snapshot } from './test-fixtures';

const trackEvent = vi.fn();
vi.mock('@/lib/analytics', () => ({ trackEvent: (...a: unknown[]) => trackEvent(...a) }));

const { useSnapshotOffer } = await import('@/hooks/use-snapshot-offer');
const { SnapshotOfferCard } = await import('./snapshot-offer');

const REPORT = 'acae9782-1111-4222-8333-444455556666';
const PATH = `/api/report/${REPORT}/ai-snapshot`;
const SITE = { id: DOMAIN, hostname: 'example.com' };
const offer = (state: SnapshotOfferState, over: Partial<SnapshotOffer> = {}): SnapshotOffer => ({
  state,
  hostname: 'example.com',
  site: null,
  view: null,
  ...over,
});
const done = (mentioned: number, answers = 20) =>
  offer('done', { site: SITE, view: snapshot({ mentioned, answers }) });

let isOpen = true;
function Card() {
  const { data } = useSnapshotOffer(REPORT);
  return <SnapshotOfferCard reportId={REPORT} offer={data} isMain isOpen={isOpen} />;
}
let routes: Routes;
async function show(reply: Reply | SnapshotOffer) {
  routes = {
    '/api/csrf-token': { body: { csrfToken: 'token' } },
    '/api/auth/user': { status: 401, body: { message: 'Not signed in' } },
    [PATH]: 'body' in reply ? (reply as Reply) : ok(reply),
  };
  const fetch = stubFetch(routes);
  await render(<Card />);
  await settle();
  return fetch;
}
const link = (href: string) => document.querySelector<HTMLAnchorElement>(`a[href="${href}"]`);

beforeEach(() => void window.history.pushState({}, '', `/report/${REPORT}?tab=summary`));
afterEach(() => {
  isOpen = true;
  cleanup();
  trackEvent.mockReset();
});

describe('SnapshotOfferCard', () => {
  it('shows nothing when hidden, and nothing when the answer does not load', async () => {
    for (const reply of [offer('hidden'), { status: 503, body: {} }]) {
      await show(reply);
      expect(pageText()).toBe('');
      expect(trackEvent).not.toHaveBeenCalled();
      cleanup();
    }
  });

  it('a visitor creates an account and comes back to this report', async () => {
    await show(offer('sign_up'));
    expect(pageText()).toContain('example.com');
    const back = encodeURIComponent(`/report/${REPORT}?tab=summary`);
    expect(link(`/auth/register?returnTo=${back}`)?.textContent).toBe('Create a free account');
    expect(link(`/auth/login?returnTo=${back}`)?.textContent).toBe('Sign in');
    expect(pageText()).not.toContain('This adds');
  });

  it('a free account reads that the click adds the site', async () => {
    await show(offer('available'));
    expect(pageText()).toContain('This adds example.com to your account');
    expect(buttonByName('Ask the AI engines')).toBeDefined();
  });

  it('counts the offer once, only for the 2 states with an offer', async () => {
    await show(offer('available'));
    expect(trackEvent.mock.calls).toEqual([
      ['ai_snapshot_offer_shown', { reportId: REPORT, state: 'available' }],
    ]);
    cleanup();
    trackEvent.mockReset();
    await show(offer('queued', { site: SITE }));
    expect(trackEvent).not.toHaveBeenCalled();
  });

  it('counts nothing while its tab is closed, because the page keeps it there', async () => {
    isOpen = false;
    for (const reply of [offer('available'), done(3)]) {
      await show(reply);
      expect(document.querySelector('[data-testid="snapshot-offer"]')).not.toBeNull();
      expect(trackEvent).not.toHaveBeenCalled();
      cleanup();
    }
  });

  it('the click sends one POST and shows the queue', async () => {
    const fetch = await show(offer('available'));
    routes[PATH] = ok(offer('queued', { site: SITE }));
    const button = buttonByName('Ask the AI engines')!;
    await act(async () => {
      button.click();
      button.click();
    });
    await settle();
    const posts = fetch.mock.calls.filter(([, init]) => init?.method === 'POST');
    expect(posts.map(([url]) => String(url))).toEqual([PATH]);
    expect(pageText()).toContain('in the queue');
    expect(pageText()).toContain('email');
    expect(pageText()).toContain('This usually takes 5 to 10 minutes.');
    expect(buttonByName('Ask the AI engines')).toBeUndefined();
  });

  it('after an error the person can try again', async () => {
    await show(offer('available'));
    routes[PATH] = { status: 503, body: { message: 'Down' } };
    await click(buttonByName('Ask the AI engines'));
    await settle();
    expect(document.querySelector('[role="alert"]')?.textContent).toContain('did not start');
    expect(buttonByName('Ask the AI engines')?.disabled).toBe(false);
  });

  it('running names the engines that we ask', async () => {
    await show(offer('running', { site: SITE }));
    expect(pageText()).toContain('We are asking 4 AI engines about example.com');
  });

  it.each([
    [2, 'Your brand appears in 2 of 20 AI answers'],
    [20, 'Your brand appears in all 20 AI answers'],
    [0, 'None of the 20 AI answers names your brand'],
  ])('done with %i of 20 answers', async (mentioned, line) => {
    await show(done(mentioned));
    expect(pageText()).toContain(line);
    expect(pageText()).toContain('What is AI readiness?');
    expect(pageText()).toContain('up to 25 prompts 3 times a week');
    expect(link('/pricing')).not.toBeNull();
  });

  it('names the site that uses the free snapshot', async () => {
    await show(offer('other_site', { site: { id: 'd2', hostname: 'other.com' } }));
    expect(link('/dashboard/domains/d2/visibility')?.textContent).toContain('other.com');
    cleanup();
    await show(offer('other_site'));
    expect(pageText()).toContain('a site that you removed');
    expect(document.querySelector('a')).toBeNull();
  });

  it('says why a site of another account cannot start', async () => {
    await show(offer('taken'));
    expect(pageText()).toContain('Another account has verified example.com');
    expect(document.querySelector('button, a')).toBeNull();
  });
});
