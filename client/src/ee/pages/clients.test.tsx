// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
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

const state = vi.hoisted(() => ({ account: null as AccountView | null }));
vi.mock('@/hooks/use-auth', () => ({
  useAuth: () => ({ user: { id: 'u1' }, account: state.account, isLoading: false }),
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

describe('Clients page: plan', () => {
  it('shows the upgrade card and asks for no client when the plan is not Agency', async () => {
    const mock = await show({}, view({ plan: 'pro3' }));
    expect(pageText()).toContain('Clients are part of the Agency plans');
    expect(callsTo(mock, 'GET', CLIENTS)).toHaveLength(0);
  });
});
