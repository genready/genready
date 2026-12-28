// @vitest-environment jsdom
import { act } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import {
  buttonByName,
  cleanup,
  click,
  notFound,
  pageText,
} from '@/components/search-console/test-utils';
import { DOMAIN } from '@/components/ai-visibility/test-fixtures';
import { selfHost } from '@shared/selfHost';
import { linkByName, openSite } from './test-utils';

const toast = vi.hoisted(() => vi.fn());
vi.mock('@/hooks/use-auth', () => ({
  useAuth: () => ({
    user: { plan: 'pro', role: 'user' },
    isAdmin: false,
    account: null,
    isLoading: false,
  }),
}));
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast }) }));
vi.mock('@/hooks/use-hidden-site-parts', () => ({ useHiddenSiteParts: () => new Set() }));
vi.mock('@shared/selfHost', async (original) => ({
  ...(await original<typeof import('@shared/selfHost')>()),
  selfHost: vi.fn(() => null),
}));

const open = (domain = {}) => openSite({ at: '/settings', domain });
const row = (title: string) =>
  [...document.querySelectorAll('[data-testid="setting-row"]')].find((el) =>
    el.textContent?.startsWith(title),
  );
const inDialog = (name: string) =>
  [...document.querySelectorAll('[role="alertdialog"] button')].find((b) => b.textContent === name);

afterEach(() => {
  cleanup();
  vi.mocked(selfHost).mockReturnValue(null);
});

it('a site that is not verified has the button that opens the steps, and says it once', async () => {
  await open({ verificationStatus: 'unverified', verificationToken: 't' });
  expect(row('Ownership')?.textContent).toContain('Not verified');
  expect(buttonByName('Verify this site')).toBeUndefined();
  await click(buttonByName('Verify'));
  expect(document.querySelector('[role="dialog"]')).not.toBeNull();
});

it('a verified site says so, and has nothing to verify', async () => {
  await open();
  expect(row('Ownership')?.textContent).toContain('Verified');
  expect(buttonByName('Verify')).toBeUndefined();
});

it('leads to the connections of the account', async () => {
  await open();
  expect(row('Connections')?.textContent).toContain('Google Search Console');
  expect(linkByName('Manage')?.getAttribute('href')).toBe('/dashboard/domains');
});

it('a self-hosted copy verifies no site, so it has no such row', async () => {
  vi.mocked(selfHost).mockReturnValue({ address: 'http://localhost', turnstileSiteKey: null });
  await open();
  expect(row('Ownership')).toBeUndefined();
  expect(row('Connections')).toBeDefined();
});

it('asks before it deletes the site, then opens the list of sites', async () => {
  const { requests, address } = await open();
  await click(buttonByName('Delete site'));
  expect(pageText()).toContain('Delete example.com?');
  const before = requests().length;
  await click(inDialog('Cancel'));
  expect(requests()).toHaveLength(before);
  await click(buttonByName('Delete site'));
  await click(inDialog('Delete site'));
  expect(address()).toBe('/dashboard/domains');
  expect(toast.mock.calls[0][0].title).toBe('Site deleted');
});

it('says when the site could not be deleted, and stays', async () => {
  const { fetch, address } = await open();
  await click(buttonByName('Delete site'));
  await act(async () => {
    fetch.mockResolvedValue(new Response(JSON.stringify(notFound.body), { status: 500 }));
  });
  await click(inDialog('Delete site'));
  expect(address()).toBe(`/dashboard/domains/${DOMAIN}/settings`);
  expect(toast.mock.calls[0][0].title).toBe('Could not delete the site');
});
