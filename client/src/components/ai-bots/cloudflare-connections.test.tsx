// @vitest-environment jsdom
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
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
  type Reply,
} from '../search-console/test-utils';
import { csrf } from '../ai-visibility/test-fixtures';
import { cloudflareDisabled, connection, CONNECTIONS, DOMAIN } from './test-fixtures';

const auth = {
  user: { plan: 'pro1' },
  isAdmin: false,
  account: null as { role: string; plan: string } | null,
};
const toast = vi.fn();
const startCloudflareConnect = vi.fn();
vi.mock('@/hooks/use-auth', () => ({ useAuth: () => auth }));
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast }) }));
vi.mock('@/lib/ai-bots', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/ai-bots')>()),
  startCloudflareConnect: (...a: unknown[]) => startCloudflareConnect(...a),
}));

const { CloudflareConnections } = await import('./cloudflare-connections');

const sites = [
  { id: DOMAIN, hostname: 'example.com' },
  { id: 'd2', hostname: 'other.com' },
];
const active = connection();
const revoked = connection({
  id: '22222222-2222-4222-8222-222222222222',
  label: 'Old account',
  status: 'revoked',
  zones: [],
});

async function show(reply: Reply) {
  const mock = stubFetch({
    ...csrf,
    [CONNECTIONS]: reply,
    [`${CONNECTIONS}/${active.id}`]: { body: { success: true } },
  });
  const host = await render(<CloudflareConnections sites={sites} />);
  return { mock, host };
}

beforeEach(() => window.history.replaceState(null, '', '/dashboard/domains'));
afterEach(() => {
  cleanup();
  auth.user = { plan: 'pro1' };
  auth.account = null;
});

describe('CloudflareConnections', () => {
  it('lists each connection with its status and its sites', async () => {
    await show(ok([active, revoked]));
    const [first, second] = [...document.querySelectorAll('li')].map((li) => li.textContent);
    expect(first).toContain('Acme Agency');
    expect(first).toContain('Connected');
    expect(first).toContain('example.com');
    expect(first).not.toContain('unused.org');
    expect(second).toContain('Old account');
    expect(second).toContain('Access ended');
    expect(second).toContain('No linked site');
    expect(buttonByName('Reconnect Acme Agency')).toBeUndefined();
    await click(buttonByName('Reconnect Old account'));
    expect(startCloudflareConnect).toHaveBeenCalledWith();
  });

  it('offers Connect when there is no connection', async () => {
    await show(ok([]));
    expect(buttonByName('Connect Cloudflare')).toBeDefined();
    expect(pageText()).toContain('The approval covers your whole Cloudflare account.');
  });

  it('the dialog says that the visits are deleted, then it disconnects', async () => {
    const { mock } = await show(ok([active]));
    await click(buttonByName('Disconnect Acme Agency'));
    expect(pageText()).toContain(
      'This also deletes the bot visits that GenReady stored from this Cloudflare account.',
    );
    expect(mock.mock.calls.some(([, init]) => init?.method === 'DELETE')).toBe(false);
    await click(buttonByName('Disconnect'));
    const del = mock.mock.calls.find(([, init]) => init?.method === 'DELETE');
    expect(String(del?.[0])).toBe(`${CONNECTIONS}/${active.id}`);
    expect(requestedPaths(mock).filter((p) => p === CONNECTIONS)).toHaveLength(2);
    expect(document.activeElement?.id).toBe('cloudflare-heading');
  });

  it('keeps the button focusable while it disconnects', async () => {
    const { mock } = await show(ok([active]));
    const answer = mock.getMockImplementation()!;
    let finish: () => void = () => undefined;
    mock.mockImplementation(async (input, init) => {
      if (init?.method === 'DELETE') await new Promise<void>((resolve) => (finish = resolve));
      return answer(input, init);
    });
    await click(buttonByName('Disconnect Acme Agency'));
    await click(buttonByName('Disconnect'));
    const button = buttonByName('Disconnect Acme Agency');
    expect(button?.getAttribute('aria-disabled')).toBe('true');
    expect(button?.disabled).toBe(false);
    await click(button);
    expect(document.querySelector('[role="alertdialog"]')).toBeNull();
    await act(async () => finish());
    await settle();
    expect(document.activeElement?.id).toBe('cloudflare-heading');
  });

  it('Cancel gives the focus back to the button', async () => {
    await show(ok([active]));
    const button = buttonByName('Disconnect Acme Agency');
    button?.focus();
    await click(button);
    await click(buttonByName('Cancel'));
    expect(document.activeElement).toBe(button);
  });

  it('a member sees the list without buttons', async () => {
    auth.account = { role: 'member', plan: 'pro1' };
    await show(ok([active, revoked]));
    expect(pageText()).toContain('Acme Agency');
    expect(pageText()).toContain('Only the account owner can connect Cloudflare.');
    expect(document.querySelectorAll('button')).toHaveLength(0);
  });

  it('renders nothing when Cloudflare is switched off on the server', async () => {
    const { host } = await show(cloudflareDisabled);
    expect(host.innerHTML).toBe('');
  });

  it('says when the connections could not be loaded', async () => {
    await show({ status: 503, body: {} });
    expect(pageText()).toContain('Could not load the Cloudflare connections. Try again later.');
  });

  it('without the feature it shows only a connection that exists, with Disconnect', async () => {
    auth.user = { plan: 'free' };
    const { host } = await show(ok([]));
    expect(host.innerHTML).toBe('');
    cleanup();
    await show(ok([active, revoked]));
    expect(buttonByName('Disconnect Acme Agency')).toBeDefined();
    expect(buttonByName(/^(Rec|C)onnect/)).toBeUndefined();
  });

  describe('the reload after a slow connect', () => {
    beforeEach(() => vi.useFakeTimers({ shouldAdvanceTime: true }));
    afterEach(() => void vi.useRealTimers());

    async function seconds(n: number) {
      for (let i = 0; i < n; i += 10) {
        await act(async () => {
          await vi.advanceTimersByTimeAsync(10_000);
        });
        await settle();
      }
    }
    const notLinked = connection({ id: 'new', zones: [{ name: 'other.com', domainIds: [] }] });

    async function open(query: string, list = [notLinked]) {
      window.history.replaceState(null, '', `/dashboard/domains${query}`);
      const { mock } = await show(ok(list));
      return {
        loads: () => requestedPaths(mock).length,
        answer: (reply: Reply) =>
          mock.mockImplementation(async () =>
            Response.json(reply.body, { status: reply.status ?? 200 }),
          ),
      };
    }

    it('asks every 10 seconds until the new connection has a site', async () => {
      // The other connection has a site already, so it does not end the reload.
      const server = await open('?cf=connected', [active, notLinked]);
      await seconds(20);
      expect(server.loads()).toBe(3);
      const linked = { ...notLinked, zones: [{ name: 'other.com', domainIds: ['d2'] }] };
      server.answer(ok([active, linked]));
      await seconds(10);
      expect(pageText()).not.toContain('No linked site');
      await seconds(60);
      expect(server.loads()).toBe(4);
    });

    it('stops after 3 minutes', async () => {
      const server = await open('?cf=connected');
      await seconds(200);
      const loads = server.loads();
      expect(loads).toBeGreaterThanOrEqual(17);
      expect(loads).toBeLessThanOrEqual(19);
      await seconds(120);
      expect(server.loads()).toBe(loads);
    });

    it('goes on after a load that failed', async () => {
      const server = await open('?cf=connected');
      server.answer({ status: 503, body: {} });
      await seconds(10);
      server.answer(ok([active]));
      await seconds(10);
      expect(pageText()).toContain('example.com');
      expect(pageText()).not.toContain('Could not load');
    });

    it.each(['', '?cf=connected&linked=0', '?cf=error&reason=denied'])(
      'does not ask again with the address "%s"',
      async (query) => {
        const server = await open(query);
        const loads = server.loads();
        await seconds(60);
        expect(server.loads()).toBe(loads);
      },
    );
  });

  it('shows the callback result once and loads the list again', async () => {
    window.history.replaceState(null, '', '/dashboard/domains?cf=error&reason=sync');
    await show(ok([active]));
    expect(toast).toHaveBeenCalledTimes(1);
    expect(toast.mock.calls[0][0].title).toContain('Cloudflare is connected');
    expect(window.location.search).toBe('');
  });
});
