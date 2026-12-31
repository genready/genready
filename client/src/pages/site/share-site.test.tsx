// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buttonByName, cleanup, click, pageText } from '@/components/search-console/test-utils';
import { DOMAIN } from '@/components/ai-visibility/test-fixtures';
import { trackEvent } from '@/lib/analytics';
import { openSite, siteAnswer, type RunStatus } from './test-utils';

const toast = vi.hoisted(() => vi.fn());
vi.mock('@/hooks/use-auth', () => ({
  useAuth: () => ({ user: { plan: 'pro', role: 'user' }, isAdmin: false, account: null }),
}));
vi.mock('@/lib/analytics', () => ({ trackEvent: vi.fn() }));
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast }) }));

const SHARING = `/api/domains/${DOMAIN}/sharing`;
const LINK = `http://localhost:3000/domains/${DOMAIN}`;
const copy = vi.fn(async () => undefined);
const linkField = () => document.querySelector<HTMLInputElement>('input[readonly]');
const on = { on: true, canStop: true };
const off = { on: false, canStop: false };

async function openShare(
  sharing: object | undefined,
  put: { status?: number; body: unknown },
  status: RunStatus = 'complete',
) {
  const site = await openSite({
    at: '/settings',
    status,
    answer: { sharing },
    routes: { [SHARING]: put },
  });
  await click(buttonByName('Share site health report'));
  return {
    ...site,
    /** What the page sent to the sharing address. */
    sent: () =>
      site.fetch.mock.calls
        .filter(([url]) => String(url).endsWith(SHARING))
        .map(([, init]) => [init?.method, JSON.parse(String(init?.body))]),
    /** The next read of the site gives this. */
    next: (state: object) =>
      site.setRoutes({
        [`/api/domains/${DOMAIN}`]: {
          body: siteAnswer('complete', { answer: { sharing: state } }),
        },
      }),
  };
}

beforeEach(() => {
  toast.mockReset();
  copy.mockClear();
  Object.defineProperty(navigator, 'clipboard', { value: { writeText: copy }, configurable: true });
});
afterEach(cleanup);

describe('Share on a site', () => {
  it('shares nothing before the owner makes a link', async () => {
    const { sent } = await openShare(off, { body: { sharing: on } });
    expect(pageText()).toContain('Anyone with the link can read the report, without an account.');
    expect(pageText()).toContain('AI visibility, Google Search and AI bot visits stay private.');
    expect(linkField()).toBeNull();
    expect(sent()).toEqual([]);
    expect(copy).not.toHaveBeenCalled();
  });

  it('makes the link, then copies it', async () => {
    const { sent, next } = await openShare(off, { body: { sharing: on } });
    next(on);
    await click(buttonByName('Create link'));
    expect(sent()).toEqual([['PUT', { on: true }]]);
    expect(linkField()?.value).toBe(LINK);
    const shared = () =>
      vi.mocked(trackEvent).mock.calls.filter(([name]) => name === 'share_link_copied');
    expect(shared()).toEqual([]);
    await click(buttonByName('Copy link'));
    expect(copy).toHaveBeenCalledWith(LINK);
    expect(shared()).toEqual([['share_link_copied', { kind: 'site' }]]);
    expect(pageText()).toContain('Link copied');
  });

  it('stops the sharing', async () => {
    const { sent, next } = await openShare(on, { body: { sharing: off } });
    expect(linkField()?.value).toBe(LINK);
    next(off);
    await click(buttonByName('Stop sharing'));
    expect(sent()).toEqual([['PUT', { on: false }]]);
    expect(linkField()).toBeNull();
    expect(buttonByName('Create link')).toBeDefined();
  });

  it('can stop the sharing while a scan runs, when there is no finished report', async () => {
    const { sent } = await openShare(on, { body: { sharing: off } }, 'analyzing');
    await click(buttonByName('Stop sharing'));
    expect(sent()).toEqual([['PUT', { on: false }]]);
  });

  it('is not there before the first report of a private site', async () => {
    await openSite({ at: '/settings', status: 'analyzing', answer: { sharing: off } });
    expect(buttonByName('Share site health report')).toBeUndefined();
  });

  it('says that the links of single pages stay open', async () => {
    await openShare(on, { body: {} });
    expect(pageText()).toContain('Links to the reports of single pages stay open.');
  });

  it('has no stop for an account that shares every site', async () => {
    await openShare({ on: true, canStop: false }, { body: {} });
    expect(linkField()?.value).toBe(LINK);
    expect(buttonByName('Stop sharing')).toBeUndefined();
  });

  it('says when the change failed, and stays as it was', async () => {
    await openShare(undefined, { status: 500, body: { error: 'internal_error' } });
    await click(buttonByName('Create link'));
    expect(toast).toHaveBeenCalledWith(
      expect.objectContaining({ title: 'Could not create the link', variant: 'destructive' }),
    );
    expect(linkField()).toBeNull();
  });
});
