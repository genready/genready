// @vitest-environment jsdom
import { describe, it, expect, afterEach, vi, beforeEach } from 'vitest';
import type { ConnectionView } from '@shared/searchConsoleTypes';
import {
  buttonByName,
  cleanup,
  click,
  notFound,
  ok,
  pageText,
  render,
  requestedPaths,
  stubFetch,
} from './test-utils';

const toast = vi.fn();
const startGoogleConnect = vi.fn();
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast }) }));
vi.mock('@/hooks/use-auth', () => ({ useAuth: () => ({ user: { plan: 'pro' }, isAdmin: false }) }));
vi.mock('@/lib/search-console', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/search-console')>()),
  startGoogleConnect: () => startGoogleConnect(),
}));

const { ConnectionsPanel } = await import('./connections-panel');

const active: ConnectionView = {
  id: '11111111-1111-4111-8111-111111111111',
  googleEmail: 'owner@example.com',
  status: 'active',
  properties: [
    { siteUrl: 'sc-domain:example.com', permissionLevel: 'siteOwner', domainIds: ['d1'] },
    { siteUrl: 'https://shop.example.org/', permissionLevel: 'siteOwner', domainIds: [] },
  ],
};
const revoked: ConnectionView = {
  id: '22222222-2222-4222-8222-222222222222',
  googleEmail: 'old@example.com',
  status: 'revoked',
  properties: [],
};

beforeEach(() => {
  window.history.replaceState(null, '', '/dashboard/domains');
});
afterEach(cleanup);

describe('ConnectionsPanel', () => {
  it('says Search Console is not configured and offers no Connect button', async () => {
    stubFetch({ '/api/search-console/connections': notFound });
    await render(<ConnectionsPanel />);
    expect(pageText()).toContain('Google Search Console is not configured.');
    expect(buttonByName('Connect Google Search Console')).toBeUndefined();
  });

  it('offers Connect when there is no connection, and sends the browser to Google', async () => {
    stubFetch({ '/api/search-console/connections': ok([]) });
    await render(<ConnectionsPanel />);
    await click(buttonByName('Connect Google Search Console'));
    expect(startGoogleConnect).toHaveBeenCalledTimes(1);
  });

  it('lists each connection with its email, status and property count', async () => {
    stubFetch({ '/api/search-console/connections': ok([active, revoked]) });
    await render(<ConnectionsPanel />);
    const text = pageText();
    expect(text).toContain('owner@example.com');
    expect(text).toContain('Connected');
    expect(text).toContain('2 properties');
    expect(text).toContain('old@example.com');
    expect(text).toContain('Access ended');
    expect(buttonByName('Reconnect old@example.com')).toBeDefined();
    expect(buttonByName('Reconnect owner@example.com')).toBeUndefined();
  });

  it('asks for confirmation before it disconnects', async () => {
    const fetchMock = stubFetch({
      '/api/search-console/connections': ok([active]),
      [`/api/search-console/connections/${active.id}`]: { body: { success: true } },
      '/api/csrf-token': { body: { csrfToken: 't' } },
    });
    await render(<ConnectionsPanel />);
    await click(buttonByName('Disconnect owner@example.com'));

    expect(document.querySelector('[role="alertdialog"]')).not.toBeNull();
    expect(pageText()).toContain('Disconnect owner@example.com?');
    expect(fetchMock.mock.calls.some(([, init]) => init?.method === 'DELETE')).toBe(false);

    await click(buttonByName('Disconnect'));
    const del = fetchMock.mock.calls.find(([, init]) => init?.method === 'DELETE');
    expect(String(del?.[0])).toBe(`/api/search-console/connections/${active.id}`);
  });

  it('lists the properties no site uses yet, with Add as domain', async () => {
    stubFetch({ '/api/search-console/connections': ok([active]) });
    await render(<ConnectionsPanel />);
    const list = document.querySelector('[data-testid="gsc-unlinked"]');
    expect(list?.textContent).toContain('Not monitored yet');
    expect(list?.textContent).toContain('shop.example.org');
    expect(list?.textContent).not.toContain('sc-domain:example.com');
    expect(buttonByName('Add shop.example.org as a domain')).toBeDefined();
  });

  it('adds an unlinked property as a domain', async () => {
    const fetchMock = stubFetch({
      '/api/search-console/connections': ok([active]),
      '/api/domains': { status: 201, body: { domain: { id: 'd2' } } },
      '/api/csrf-token': { body: { csrfToken: 't' } },
    });
    await render(<ConnectionsPanel />);
    await click(buttonByName('Add shop.example.org as a domain'));
    const post = fetchMock.mock.calls.find(
      ([url, init]) => String(url) === '/api/domains' && init?.method === 'POST',
    );
    expect(JSON.parse(String(post?.[1]?.body))).toEqual({ hostname: 'shop.example.org' });
    expect(
      requestedPaths(fetchMock).filter((p) => p === '/api/search-console/connections'),
    ).toHaveLength(2);
  });

  it('shows the callback result once and removes it from the address', async () => {
    window.history.replaceState(
      null,
      '',
      '/dashboard/domains?gsc=connected&linked=2&verified=1&tab=x',
    );
    stubFetch({ '/api/search-console/connections': ok([active]) });
    await render(<ConnectionsPanel />);
    expect(toast).toHaveBeenCalledWith({ title: 'Connected. 2 sites linked, 1 verified.' });
    expect(window.location.search).toBe('?tab=x');
  });

  it('asks for the Search Console permission after a scope refusal', async () => {
    window.history.replaceState(null, '', '/dashboard/domains?gsc=error&reason=scope');
    stubFetch({ '/api/search-console/connections': ok([]) });
    await render(<ConnectionsPanel />);
    expect(toast).toHaveBeenCalledWith(
      expect.objectContaining({
        title:
          'Could not connect Google Search Console. Allow access to Search Console data and try again.',
      }),
    );
    expect(window.location.search).toBe('');
  });
});
