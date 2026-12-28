// @vitest-environment jsdom
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { selfHost } from '@/lib/self-host';
import {
  buttonByName,
  click,
  cleanup,
  disabled,
  notFound,
  ok,
  render,
  requestedPaths,
  settle,
  stubFetch,
  type Routes,
} from '@/components/search-console/test-utils';
import { aiSnapshotQuery } from './use-ai-visibility';
import { useHiddenSiteParts } from './use-hidden-site-parts';

const auth = vi.hoisted(() => ({ plan: 'pro1' }));
vi.mock('@/hooks/use-auth', () => ({
  useAuth: () => ({ user: { id: 'u1', plan: auth.plan }, isAdmin: false, account: null }),
}));
vi.mock('@/lib/self-host', () => ({ selfHost: vi.fn(() => null) }));

const cloudflareOff = {
  status: 404,
  body: { success: false, error: { code: 'CLOUDFLARE_DISABLED', message: 'Off.' } },
};
const VISIBILITY = '/api/domains/7/ai-visibility';
const SNAPSHOT = '/api/domains/7/ai-visibility/snapshot';
const BOTS = '/api/domains/7/ai-bots';
const CLOUDFLARE = '/api/cloudflare/connections';
const SEARCH = '/api/search-console/connections';
const ALL_ON: Routes = {
  [VISIBILITY]: ok({ state: 'not_set_up' }),
  [SNAPSHOT]: ok({ status: 'done' }),
  [BOTS]: ok({ state: 'ok' }),
  [CLOUDFLARE]: ok([]),
  [SEARCH]: ok([]),
};

/** Every answer of the hook, in the order of the renders. */
let seen: string[][];
let client: QueryClient;
function Probe({ siteId }: { siteId?: string }) {
  seen.push([...useHiddenSiteParts(siteId)]);
  return null;
}
const open = (siteId?: string) =>
  render(
    <QueryClientProvider client={client}>
      <Probe siteId={siteId} />
    </QueryClientProvider>,
  );

beforeEach(() => {
  seen = [];
  auth.plan = 'pro1';
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  vi.mocked(selfHost).mockReturnValue(null);
});
afterEach(cleanup);

describe('useHiddenSiteParts', () => {
  it('hides nothing when every part answers', async () => {
    stubFetch(ALL_ON);
    await open('7');
    expect(seen.at(-1)).toEqual([]);
  });

  it.each([
    ['search', { [SEARCH]: disabled }],
    ['bots', { [BOTS]: cloudflareOff }],
    ['visibility', { [VISIBILITY]: notFound }],
  ])('hides %s when the server has it switched off', async (part, routes) => {
    stubFetch({ ...ALL_ON, ...routes });
    await open('7');
    expect(seen.at(-1)).toEqual([part]);
  });

  it('keeps a part whose answer failed for another reason', async () => {
    const failed = { status: 500, body: {} };
    stubFetch({ [SEARCH]: failed, [BOTS]: failed, [VISIBILITY]: failed });
    await open('7');
    expect(seen.at(-1)).toEqual([]);
  });

  // The request starts the one free snapshot of the account.
  it('never asks for the snapshot of a free account', async () => {
    auth.plan = 'free';
    const fetch = stubFetch({ ...ALL_ON, [SNAPSHOT]: notFound, [CLOUDFLARE]: cloudflareOff });
    await open('7');
    expect(seen.at(-1)).toEqual(['bots']);
    expect(requestedPaths(fetch).sort()).toEqual([CLOUDFLARE, SEARCH].sort());
  });

  it('uses the answer that the section of a free account got', async () => {
    auth.plan = 'free';
    const fetch = stubFetch({ ...ALL_ON, [SNAPSHOT]: notFound });
    await open('7');
    expect(seen.at(-1)).toEqual([]);
    await client.fetchQuery(aiSnapshotQuery('7')).catch(() => {});
    await settle();
    expect(seen.at(-1)).toEqual(['visibility']);
    expect(requestedPaths(fetch).filter((path) => path === SNAPSHOT)).toHaveLength(1);
  });

  it('sends nothing without a site', async () => {
    const fetch = stubFetch(ALL_ON);
    await open(undefined);
    expect(fetch).not.toHaveBeenCalled();
    expect(seen.at(-1)).toEqual([]);
  });

  it('hides nothing on a self-hosted copy, and asks nothing', async () => {
    vi.mocked(selfHost).mockReturnValue({ address: 'http://localhost', turnstileSiteKey: null });
    const fetch = stubFetch({});
    await open('7');
    expect(fetch).not.toHaveBeenCalled();
    expect(seen.at(-1)).toEqual([]);
  });

  it('knows the answer from the first render when it is in the cache', async () => {
    stubFetch({ ...ALL_ON, [SEARCH]: disabled });
    await open('7');
    cleanup();
    const fetch = stubFetch({ ...ALL_ON, [SEARCH]: disabled });
    seen = [];
    await open('7');
    expect(new Set(seen.map(String))).toEqual(new Set(['search']));
    expect(fetch).not.toHaveBeenCalled();
  });

  it('keeps the menu while the same question is asked again', async () => {
    stubFetch({ ...ALL_ON, [SEARCH]: disabled });
    await open('7');
    seen = [];
    void client.refetchQueries({ queryKey: ['search-console'] });
    await settle();
    expect(seen.map(String).every((parts) => parts === 'search')).toBe(true);
  });

  /** The menu stays mounted when the person picks another site. */
  async function pickSites(...sites: string[]) {
    function Menu() {
      const [open, setOpen] = useState(0);
      return (
        <>
          <button onClick={() => setOpen(open + 1)}>Next site</button>
          <Probe siteId={sites[open]} />
        </>
      );
    }
    await render(
      <QueryClientProvider client={client}>
        <Menu />
      </QueryClientProvider>,
    );
    for (let next = 1; next < sites.length; next++) {
      seen = [];
      await click(buttonByName('Next site'));
      await settle();
    }
  }

  // Nothing asks for the snapshot of the next site, so no answer would ever correct it.
  it('forgets the snapshot answer of a site on the next site of a free account', async () => {
    auth.plan = 'free';
    stubFetch({ ...ALL_ON, [SNAPSHOT]: notFound });
    await client.fetchQuery(aiSnapshotQuery('7')).catch(() => {});
    await pickSites('7', '8');
    expect(new Set(seen.map(String))).toEqual(new Set(['']));
  });

  it('keeps the menu while the answers of the next site load', async () => {
    stubFetch({ ...ALL_ON, [BOTS]: cloudflareOff, '/api/domains/8/ai-bots': cloudflareOff });
    await pickSites('7', '8');
    expect(seen.map(String).every((parts) => parts.includes('bots'))).toBe(true);
  });
});
