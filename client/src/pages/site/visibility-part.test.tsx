// @vitest-environment jsdom
import { act } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import {
  buttonByName,
  cleanup,
  click,
  ok,
  pageText,
  settle,
} from '@/components/search-console/test-utils';
import {
  BASE,
  COUNTRIES,
  draft,
  field,
  notSetUp,
  overview,
  profile,
  setValue,
} from '@/components/ai-visibility/test-fixtures';
import { openSite } from './test-utils';

vi.mock('@/hooks/use-auth', () => ({
  useAuth: () => ({
    user: { plan: 'pro', role: 'user' },
    isAdmin: false,
    account: null,
    isLoading: false,
  }),
}));
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast: vi.fn() }) }));
vi.mock('@/lib/analytics', () => ({ trackEvent: vi.fn() }));
vi.mock('@/components/ai-visibility/visibility-chart', () => ({ VisibilityChart: () => null }));

const open = (view = overview()) =>
  openSite({
    at: '/visibility',
    status: 'analyzing',
    routes: { [COUNTRIES]: ok(['BG', 'US']), [BASE]: ok(view), [`${BASE}/prompts`]: ok(profile()) },
  });
const section = () => document.querySelector('[aria-labelledby="ai-visibility-heading"]');
const dialog = () => document.querySelector('[role="dialog"]');

afterEach(cleanup);

it('the head of the page names the section', async () => {
  await open();
  expect(section()).not.toBeNull();
  expect(document.getElementById('ai-visibility-heading')?.tagName).toBe('H1');
});

it('the dialog and its edits stay when the scan completes, fails or starts', async () => {
  const { setStatus } = await open();
  await click(buttonByName('Edit prompts'));
  await click(buttonByName('Edit prompt: How do I check page 1?'));
  await setValue(field('Prompt'), 'My unsaved words');
  const before = { section: section(), dialog: dialog(), field: field('Prompt') };
  for (const next of ['complete', 'analyzing', 'failed', 'complete'] as const) {
    await setStatus(next);
    expect(section()).toBe(before.section);
    expect(dialog()).toBe(before.dialog);
    expect(field('Prompt')).toBe(before.field);
    expect(field('Prompt').value).toBe('My unsaved words');
  }
});

it('the wait for the suggestions goes on when the scan completes', async () => {
  const { setStatus } = await open(notSetUp());
  let answer: (r: Response) => void = () => undefined;
  const fetched = globalThis.fetch;
  vi.stubGlobal('fetch', (input: RequestInfo | URL, init?: RequestInit) =>
    String(input).endsWith('/setup')
      ? new Promise<Response>((resolve) => (answer = resolve))
      : fetched(input, init),
  );
  await click(buttonByName('Set up tracking'));
  await click(buttonByName('Suggest prompts'));
  await setStatus('complete');
  expect(pageText()).toContain('This can take up to 2 minutes.');
  await act(async () => answer(new Response(JSON.stringify(ok(draft(18)).body))));
  await settle();
  expect(pageText()).toContain('18 of 25 prompts');
});
