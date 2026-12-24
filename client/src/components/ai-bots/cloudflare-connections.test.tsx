// @vitest-environment jsdom
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PublicPlanName } from '@shared/plans';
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
  user: { plan: 'internal' },
  isAdmin: false,
  account: null as { role: string; plan: string } | null,
};
const sold = vi.hoisted(() => ({ plans: [] as string[] }));
const toast = vi.fn();
const startCloudflareConnect = vi.fn();
vi.mock('@shared/plans', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@shared/plans')>()),
  plansWithFeature: () => sold.plans as PublicPlanName[],
}));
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
  auth.user = { plan: 'internal' };
  auth.account = null;
  sold.plans = [];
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
    auth.account = { role: 'member', plan: 'internal' };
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

  it('renders nothing and asks for nothing while no sold plan has the feature', async () => {
    auth.user = { plan: 'agency50' };
    const { host, mock } = await show(ok([active]));
    expect(host.innerHTML).toBe('');
    expect(mock).not.toHaveBeenCalled();
  });

  it('without the feature it shows only a connection that exists, with Disconnect', async () => {
    auth.user = { plan: 'free' };
    sold.plans = ['pro1'];
    const { host } = await show(ok([]));
    expect(host.innerHTML).toBe('');
    cleanup();
    await show(ok([active, revoked]));
    expect(buttonByName('Disconnect Acme Agency')).toBeDefined();
    expect(buttonByName(/^(Rec|C)onnect/)).toBeUndefined();
  });

  describe('the reload after a connect', () => {
    beforeEach(() => vi.useFakeTimers({ shouldAdvanceTime: true }));
    afterEach(() => void vi.useRealTimers());
    async function loadsAfter(address: string, ms: number) {
      window.history.replaceState(null, '', address);
      const { mock } = await show(ok([connection({ zones: [] })]));
      expect(pageText()).toContain('No linked site');
      const before = requestedPaths(mock).length;
      mock.mockImplementation(async () => Response.json({ success: true, data: [active] }));
      await act(async () => {
        await vi.advanceTimersByTimeAsync(ms);
      });
      await settle();
      return requestedPaths(mock).length - before;
    }

    it('loads the list once more after 20 seconds, for a slow connect', async () => {
      expect(await loadsAfter('/dashboard/domains?cf=connected', 21_000)).toBe(1);
      expect(pageText()).not.toContain('No linked site');
      await act(async () => {
        await vi.advanceTimersByTimeAsync(300_000);
      });
      expect(vi.mocked(fetch).mock.calls).toHaveLength(2);
    });

    it('does not load it again after an error or without a callback', async () => {
      expect(await loadsAfter('/dashboard/domains?cf=error&reason=denied', 60_000)).toBe(0);
      cleanup();
      expect(await loadsAfter('/dashboard/domains', 60_000)).toBe(0);
    });
  });

  it('shows the callback result once and loads the list again', async () => {
    window.history.replaceState(null, '', '/dashboard/domains?cf=error&reason=sync');
    await show(ok([active]));
    expect(toast).toHaveBeenCalledTimes(1);
    expect(toast.mock.calls[0][0].title).toContain('Cloudflare is connected');
    expect(window.location.search).toBe('');
  });
});
