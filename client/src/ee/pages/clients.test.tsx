// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { Link, Route } from 'wouter';
import type { AccountView } from '@shared/ee/agency';
import {
  buttonByName,
  cleanup,
  click,
  pageText,
  render,
  stubFetch,
  type Reply,
} from '@/components/search-console/test-utils';
import { csrf, field, sentBodies, setValue } from '@/components/ai-visibility/test-fixtures';

const state = vi.hoisted(() => ({
  account: null as AccountView | null,
  brandName: null as string | null,
}));
vi.mock('@/hooks/use-auth', () => ({
  useAuth: () => ({
    user: { id: 'u1', brandName: state.brandName },
    account: state.account,
    isLoading: false,
  }),
}));
const toast = vi.fn();
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast }) }));

const { ClientsContent } = await import('./clients');

const CLIENTS = '/api/ee/clients';
const ACME = '11111111-1111-4111-8111-111111111111';
const SITE_A = '33333333-3333-4333-8333-33333333333a';
const SITE_B = '33333333-3333-4333-8333-33333333333b';

const view = (over: Partial<AccountView> = {}): AccountView => ({
  role: 'owner',
  plan: 'agency10',
  off: false,
  agencyName: 'Studio',
  clientId: null,
  clientName: null,
  ...over,
});

const acme = (over: Record<string, unknown> = {}) => ({
  id: ACME,
  name: 'Acme',
  createdAt: '2026-12-01T10:00:00.000Z',
  domainIds: [SITE_A],
  users: [
    { userId: 'u-ann', name: 'Ann Client', email: 'ann@acme.test', suspended: false },
    { userId: 'u-bob', name: 'Bob Client', email: 'bob@acme.test', suspended: false },
  ],
  invites: [
    {
      id: '22222222-2222-4222-8222-222222222222',
      email: 'cy@acme.test',
      expiresAt: '2026-12-29T10:00:00.000Z',
      expired: false,
    },
  ],
  ...over,
});

const site = (id: string, hostname: string, over: Record<string, unknown> = {}) => ({
  id,
  userId: 'u1',
  hostname,
  displayName: null,
  clientName: null,
  client: null,
  verificationStatus: 'verified',
  createdAt: '2026-12-01T10:00:00.000Z',
  pausedAt: null,
  ...over,
});

async function show(routes: Record<string, Reply>, account: AccountView = view()) {
  state.account = account;
  const mock = stubFetch({ ...csrf, ...routes });
  await render(<ClientsContent />);
  return mock;
}
const callsTo = (mock: ReturnType<typeof stubFetch>, method: string, path: string) =>
  mock.mock.calls.filter(([u, init]) => String(u) === path && init?.method === method);

afterEach(() => {
  state.brandName = null;
  cleanup();
  toast.mockClear();
});

const FROM_NAMES = 'Create clients from your existing client names';

describe('Clients page: create clients from the old names', () => {
  it('shows the button when a site has a client name and no client', async () => {
    await show({
      [CLIENTS]: { body: { clients: [acme()] } },
      '/api/domains': {
        body: {
          domains: [
            site(SITE_A, 'a.test', { client: { id: ACME, name: 'Acme' } }),
            site(SITE_B, 'b.test', { clientName: 'Northwind' }),
          ],
        },
      },
    });
    expect(buttonByName(FROM_NAMES)).toBeDefined();
  });

  it('hides the button when each named site has a client or no site has a name', async () => {
    await show({
      [CLIENTS]: { body: { clients: [acme()] } },
      '/api/domains': {
        body: {
          domains: [
            site(SITE_A, 'a.test', { clientName: 'Acme', client: { id: ACME, name: 'Acme' } }),
            site(SITE_B, 'b.test'),
          ],
        },
      },
    });
    expect(buttonByName(FROM_NAMES)).toBeUndefined();
  });

  it('sends the request and tells how many clients it made', async () => {
    const mock = await show({
      [CLIENTS]: { body: { clients: [] } },
      [`${CLIENTS}/from-names`]: { body: { created: 2, sitesAdded: 3 } },
      '/api/domains': { body: { domains: [site(SITE_B, 'b.test', { clientName: 'Northwind' })] } },
    });
    await click(buttonByName(FROM_NAMES));
    expect(callsTo(mock, 'POST', `${CLIENTS}/from-names`)).toHaveLength(1);
    expect(toast).toHaveBeenCalledWith(
      expect.objectContaining({ title: '2 clients created, 3 sites added' }),
    );
  });
});

describe('Clients page: delete', () => {
  it('names the client users who lose access, then deletes', async () => {
    const mock = await show({
      [CLIENTS]: { body: { clients: [acme()] } },
      [`${CLIENTS}/${ACME}`]: { status: 204, body: null },
      '/api/domains': { body: { domains: [site(SITE_A, 'a.test')] } },
    });
    await click(buttonByName('Delete Acme'));
    const text = pageText();
    expect(text).toContain('Delete Acme?');
    expect(text).toContain('Ann Client');
    expect(text).toContain('Bob Client');
    expect(callsTo(mock, 'DELETE', `${CLIENTS}/${ACME}`)).toHaveLength(0);
    await click(buttonByName('Delete client'));
    expect(callsTo(mock, 'DELETE', `${CLIENTS}/${ACME}`)).toHaveLength(1);
  });

  it('says that nobody loses access when the client has no login', async () => {
    await show({
      [CLIENTS]: { body: { clients: [acme({ users: [], invites: [] })] } },
      '/api/domains': { body: { domains: [] } },
    });
    await click(buttonByName('Delete Acme'));
    expect(pageText()).toContain('No client user loses access.');
  });
});

describe('Clients page: create, sites, invites', () => {
  it('creates a client from a name', async () => {
    const mock = await show({
      [CLIENTS]: { body: { clients: [] } },
      '/api/domains': { body: { domains: [] } },
    });
    await setValue(field('Client name'), 'Northwind');
    await click(buttonByName('Add client'));
    expect(sentBodies(mock, CLIENTS)).toContainEqual({ name: 'Northwind' });
  });

  it('shows the message of the server when the name is taken', async () => {
    // The list and the create share one path, so this test answers by method.
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url === '/api/csrf-token') return Response.json({ csrfToken: 't' });
        if (url === '/api/domains') return Response.json({ domains: [] });
        if (init?.method === 'POST') {
          return Response.json(
            { code: 'CLIENT_NAME_TAKEN', message: 'You already have a client with this name.' },
            { status: 409 },
          );
        }
        return Response.json({ clients: [] });
      }),
    );
    state.account = view();
    await render(<ClientsContent />);
    await setValue(field('Client name'), 'Acme');
    await click(buttonByName('Add client'));
    expect(pageText()).toContain('You already have a client with this name.');
  });

  it('saves the sites that the owner picks', async () => {
    const mock = await show({
      [CLIENTS]: { body: { clients: [acme()] } },
      [`${CLIENTS}/${ACME}/sites`]: { body: { domainIds: [SITE_A, SITE_B] } },
      '/api/domains': { body: { domains: [site(SITE_A, 'a.test'), site(SITE_B, 'b.test')] } },
    });
    await click(buttonByName('Choose sites for Acme'));
    const box = document.querySelector<HTMLInputElement>(
      `input[type="checkbox"][value="${SITE_B}"]`,
    );
    expect(box).not.toBeNull();
    await click(box ?? undefined);
    await click(buttonByName('Save sites'));
    const puts = mock.mock.calls.filter(
      ([u, init]) => String(u) === `${CLIENTS}/${ACME}/sites` && init?.method === 'PUT',
    );
    expect(puts).toHaveLength(1);
    expect(JSON.parse(String(puts[0][1]?.body))).toEqual({ domainIds: [SITE_A, SITE_B] });
  });

  it('asks before it removes a client user', async () => {
    const mock = await show({
      [CLIENTS]: { body: { clients: [acme()] } },
      [`${CLIENTS}/${ACME}/users/u-ann`]: { status: 204, body: null },
      '/api/domains': { body: { domains: [site(SITE_A, 'a.test')] } },
    });
    const path = `${CLIENTS}/${ACME}/users/u-ann`;
    await click(buttonByName('Remove Ann Client'));
    expect(pageText()).toContain('Remove Ann Client?');
    expect(pageText()).toContain('Ann Client loses access to the reports of Acme.');
    expect(callsTo(mock, 'DELETE', path)).toHaveLength(0);
    await click(buttonByName('Remove client user'));
    expect(callsTo(mock, 'DELETE', path)).toHaveLength(1);
  });

  it('lists the client users and the open invites, and sends an invite', async () => {
    const mock = await show({
      [CLIENTS]: { body: { clients: [acme()] } },
      [`${CLIENTS}/${ACME}/invites`]: { body: { inviteId: 'i1', emailSent: true } },
      '/api/domains': { body: { domains: [site(SITE_A, 'a.test')] } },
    });
    const text = pageText();
    expect(text).toContain('ann@acme.test');
    expect(text).toContain('cy@acme.test');
    expect(buttonByName('Resend invite to cy@acme.test')).toBeDefined();
    expect(buttonByName('Cancel invite to cy@acme.test')).toBeDefined();
    expect(buttonByName('Remove Ann Client')).toBeDefined();
    await setValue(field('Invite a client user to Acme'), 'dee@acme.test');
    await click(buttonByName('Send invite to Acme'));
    expect(sentBodies(mock, `${CLIENTS}/${ACME}/invites`)).toContainEqual({
      email: 'dee@acme.test',
    });
  });
});

describe('Clients page: site picker needs the site list', () => {
  const putsTo = (mock: ReturnType<typeof stubFetch>) =>
    mock.mock.calls.filter(([, init]) => init?.method === 'PUT');

  it('sends exactly the ids that are picked, the saved ones first', async () => {
    const SITE_C = '33333333-3333-4333-8333-33333333333c';
    const mock = await show({
      [CLIENTS]: { body: { clients: [acme({ domainIds: [SITE_B, SITE_A] })] } },
      [`${CLIENTS}/${ACME}/sites`]: { body: {} },
      '/api/domains': {
        body: { domains: [site(SITE_A, 'a.test'), site(SITE_B, 'b.test'), site(SITE_C, 'c.test')] },
      },
    });
    await click(buttonByName('Choose sites for Acme'));
    await click(document.querySelector(`input[type="checkbox"][value="${SITE_C}"]`) ?? undefined);
    await click(buttonByName('Save sites'));
    expect(JSON.parse(String(putsTo(mock)[0][1]?.body))).toEqual({
      domainIds: [SITE_B, SITE_A, SITE_C],
    });
  });

  it('keeps a saved site that the site list does not hold, so a save never drops it', async () => {
    const mock = await show({
      [CLIENTS]: { body: { clients: [acme({ domainIds: [SITE_A, SITE_B] })] } },
      [`${CLIENTS}/${ACME}/sites`]: { body: {} },
      '/api/domains': { body: { domains: [site(SITE_A, 'a.test')] } },
    });
    await click(buttonByName('Choose sites for Acme'));
    await click(buttonByName('Save sites'));
    expect(JSON.parse(String(putsTo(mock)[0][1]?.body))).toEqual({ domainIds: [SITE_A, SITE_B] });
  });

  it('cannot open the picker while the site list loads, and sends no save', async () => {
    const mock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === '/api/csrf-token') return Response.json({ csrfToken: 't' });
      if (url === '/api/domains') return new Promise<Response>(() => undefined);
      return Response.json({ clients: [acme()] });
    });
    vi.stubGlobal('fetch', mock);
    state.account = view();
    await render(<ClientsContent />);
    const choose = buttonByName('Choose sites for Acme');
    expect(choose?.disabled).toBe(true);
    await click(choose);
    expect(pageText()).not.toContain('You have no site yet.');
    expect(pageText()).toContain('Loading your sites');
    expect(putsTo(mock as never)).toHaveLength(0);
  });

  it('shows an error and no picker when the site list fails', async () => {
    const mock = await show({
      [CLIENTS]: { body: { clients: [acme()] } },
      '/api/domains': { status: 500, body: { message: 'The sites did not load.' } },
    });
    expect(pageText()).toContain('The sites did not load.');
    expect(buttonByName('Choose sites for Acme')?.disabled).toBe(true);
    await click(buttonByName('Choose sites for Acme'));
    expect(pageText()).not.toContain('You have no site yet.');
    expect(putsTo(mock)).toHaveLength(0);
  });
});

describe('Clients page: plan', () => {
  it('shows the upgrade card and asks for no client when the plan is not Agency', async () => {
    const mock = await show({}, view({ plan: 'pro3' }));
    expect(pageText()).toContain('Clients are part of the Agency plans');
    expect(callsTo(mock, 'GET', CLIENTS)).toHaveLength(0);
  });
});

describe('Clients page: client report', () => {
  const REPORT = `${CLIENTS}/${ACME}/report.pdf`;

  it('asks for the PDF of the client from its card', async () => {
    URL.createObjectURL = vi.fn(() => 'blob:report');
    URL.revokeObjectURL = vi.fn();
    const saved = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    const mock = await show({
      [CLIENTS]: { body: { clients: [acme()] } },
      [REPORT]: { body: {} },
      '/api/domains': { body: { domains: [site(SITE_A, 'a.test')] } },
    });
    await click(buttonByName('Download report for Acme'));
    expect(mock.mock.calls.some(([u]) => String(u) === REPORT)).toBe(true);
    expect(saved).toHaveBeenCalledTimes(1);
    saved.mockRestore();
  });

  it('switches the button off for a client with no site', async () => {
    await show({
      [CLIENTS]: { body: { clients: [acme({ domainIds: [] })] } },
      '/api/domains': { body: { domains: [] } },
    });
    expect(buttonByName('Download report for Acme')?.disabled).toBe(true);
  });
});

describe('Clients page: hash target', () => {
  const NORTH = '44444444-4444-4444-8444-444444444444';
  const routes = {
    [CLIENTS]: {
      body: { clients: [acme(), acme({ id: NORTH, name: 'Northwind', domainIds: [] })] },
    },
    '/api/domains': { body: { domains: [site(SITE_A, 'a.test')] } },
  };
  const card = (id: string) => document.getElementById(`client-${id}`);
  const scrolled = vi.fn();

  beforeEach(() => scrolled.mockClear());
  afterEach(() => {
    window.location.hash = '';
  });

  async function showAt(hash: string) {
    window.location.hash = hash;
    Element.prototype.scrollIntoView = scrolled;
    await show(routes);
  }

  it('gives each client card an id', async () => {
    await showAt('');
    expect(card(ACME)).not.toBeNull();
    expect(card(NORTH)).not.toBeNull();
  });

  it('scrolls to the client in the hash once the list has loaded and marks it', async () => {
    await showAt(`#client-${NORTH}`);
    expect(scrolled).toHaveBeenCalledTimes(1);
    expect(scrolled.mock.contexts[0]).toBe(card(NORTH));
    expect(card(NORTH)?.dataset.marked).toBe('true');
    expect(card(ACME)?.dataset.marked).toBeUndefined();
  });

  it('clears the mark after 2 seconds', async () => {
    const set = vi.spyOn(globalThis, 'setTimeout');
    const clear = vi.spyOn(globalThis, 'clearTimeout');
    await showAt(`#client-${NORTH}`);
    expect(card(NORTH)?.dataset.marked).toBe('true');
    const call = set.mock.calls.find(([, ms]) => ms === 2000);
    expect(call).toBeDefined();
    await act(async () => {
      (call?.[0] as () => void)();
    });
    expect(card(NORTH)?.dataset.marked).toBeUndefined();
    set.mockRestore();
    clear.mockRestore();
  });

  it('clears the timer when the page unmounts before the 2 seconds end', async () => {
    const set = vi.spyOn(globalThis, 'setTimeout');
    const cleared: unknown[] = [];
    const real = globalThis.clearTimeout;
    const clear = vi.spyOn(globalThis, 'clearTimeout').mockImplementation((id) => {
      cleared.push(id);
      real(id);
    });
    await showAt(`#client-${NORTH}`);
    const at = set.mock.calls.findIndex(([, ms]) => ms === 2000);
    const id = set.mock.results[at]?.value;
    cleanup();
    expect(cleared).toContain(id);
    set.mockRestore();
    clear.mockRestore();
  });

  it('does not scroll or mark again when the list refetches with new data', async () => {
    await showAt(`#client-${NORTH}`);
    expect(scrolled).toHaveBeenCalledTimes(1);
    // Change the list and refetch it with an edit.
    stubFetch({
      ...csrf,
      [CLIENTS]: {
        body: {
          clients: [acme(), acme({ id: NORTH, name: 'Northwind 2', domainIds: [] })],
        },
      },
      '/api/domains': { body: { domains: [site(SITE_A, 'a.test')] } },
    });
    await setValue(field('Client name'), 'Contoso');
    await click(buttonByName('Add client'));
    expect(pageText()).toContain('Northwind 2');
    expect(scrolled).toHaveBeenCalledTimes(1);
  });

  it('scrolls after an in-app navigation to /clients#client-<id>', async () => {
    Element.prototype.scrollIntoView = scrolled;
    state.account = view();
    stubFetch({ ...csrf, ...routes });
    await render(
      <>
        <Link href={`/clients#client-${NORTH}`}>go</Link>
        <Route path="/clients">
          <ClientsContent />
        </Route>
      </>,
    );
    expect(scrolled).not.toHaveBeenCalled();
    await click(document.querySelector('a') ?? undefined);
    expect(window.location.hash).toBe(`#client-${NORTH}`);
    expect(scrolled).toHaveBeenCalledTimes(1);
    expect(card(NORTH)?.dataset.marked).toBe('true');
    window.history.pushState(null, '', '/');
  });

  it('does nothing for a hash that matches no client', async () => {
    await showAt('#client-nope');
    expect(scrolled).not.toHaveBeenCalled();
    expect(document.querySelector('[data-marked]')).toBeNull();
  });

  it('scrolls without animation when the user prefers reduced motion', async () => {
    vi.stubGlobal(
      'matchMedia',
      vi.fn(() => ({ matches: true })),
    );
    await showAt(`#client-${ACME}`);
    expect(scrolled).toHaveBeenCalledWith({ block: 'start' });
  });

  it('scrolls smoothly otherwise', async () => {
    vi.stubGlobal(
      'matchMedia',
      vi.fn(() => ({ matches: false })),
    );
    await showAt(`#client-${ACME}`);
    expect(scrolled).toHaveBeenCalledWith({ block: 'start', behavior: 'smooth' });
  });
});

describe('Clients page: brand name hint', () => {
  const HINT = 'Add your brand name in Settings to show it on client reports.';
  const routes = {
    [CLIENTS]: { body: { clients: [acme()] } },
    '/api/domains': { body: { domains: [site(SITE_A, 'a.test')] } },
  };

  it('shows the hint next to the download button when the account has no brand name', async () => {
    await show(routes);
    expect(pageText()).toContain(HINT);
    const link = [...document.querySelectorAll('a')].find((a) => a.textContent === 'Settings');
    expect(link?.getAttribute('href')).toBe('/profile/branding');
  });

  it('shows the hint once, not on every client card', async () => {
    await show({
      [CLIENTS]: {
        body: {
          clients: [
            acme(),
            acme({
              id: '44444444-4444-4444-8444-444444444444',
              name: 'Northwind',
              users: [],
              invites: [],
            }),
          ],
        },
      },
      '/api/domains': { body: { domains: [site(SITE_A, 'a.test')] } },
    });
    expect(pageText().split('Add your brand name').length - 1).toBe(1);
  });

  it('shows the hint to a member', async () => {
    await show(routes, view({ role: 'member' }));
    expect(pageText()).toContain(HINT);
  });

  it('hides the hint when a brand name is set', async () => {
    state.brandName = 'Studio Nord';
    await show(routes);
    expect(pageText()).not.toContain('Add your brand name');
  });

  it('shows the hint when the brand name is only spaces', async () => {
    state.brandName = '   ';
    await show(routes);
    expect(pageText()).toContain(HINT);
  });

  it('hides the hint for a client user', async () => {
    await show(routes, view({ role: 'client' }));
    expect(pageText()).not.toContain('Add your brand name');
  });
});
