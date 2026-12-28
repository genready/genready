// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import {
  buttonByName,
  cleanup,
  click,
  pageText,
  render,
  settle,
  stubFetch,
  type Reply,
} from '../components/search-console/test-utils';
import { csrf, field, setValue } from '../components/ai-visibility/test-fixtures';
import { makeSites } from '../components/billing/test-fixtures';

const account = vi.hoisted(() => ({
  plan: 'pro3',
  trialEndsAt: null as string | null,
}));
vi.mock('@/hooks/use-usage', () => ({ useUsage: () => ({ data: { plan: account.plan } }) }));
vi.mock('@/hooks/use-auth', () => ({
  useAuth: () => ({ user: { plan: account.plan, trialEndsAt: account.trialEndsAt } }),
}));
vi.mock('../components/search-console/connections-panel', () => ({
  ConnectionsPanel: () => null,
}));
vi.mock('../components/ai-bots/cloudflare-connections', () => ({
  CloudflareConnections: ({ sites }: { sites: { hostname: string }[] }) => (
    <div data-testid="cloudflare">{sites.map((s) => s.hostname).join(' ')}</div>
  ),
}));
vi.mock('../components/add-domain-modal', () => ({
  AddDomainModal: ({ open }: { open: boolean }) => (open ? <div>ADD MODAL OPEN</div> : null),
}));
vi.mock('../components/domain-verification-modal', () => ({
  DomainVerificationModal: () => null,
}));
vi.mock('../components/domain-upgrade-prompt', () => ({
  DomainUpgradePrompt: ({ open }: { open: boolean }) =>
    open ? <div>UPGRADE PROMPT OPEN</div> : null,
}));

const { default: DomainsPage } = await import('./domains');

const rows = (paused: number[], count = 4) =>
  makeSites(count).map((s, i) => ({
    ...s,
    userId: 'u1',
    verificationStatus: 'verified',
    pausedAt: paused.includes(i) ? '2026-12-01T00:00:00.000Z' : null,
  }));

async function show(paused: number[], count = 4) {
  stubFetch({
    ...csrf,
    '/api/domains': { body: { domains: rows(paused, count) } },
    '/api/polar/subscription': {
      body: { subscription: null, siteLimit: 2, sites: { active: 2, paused: 2 } },
    },
  });
  await render(<DomainsPage />);
}

const badges = () =>
  [...document.querySelectorAll('[data-testid="badge-paused"]')].map(
    (el) => el.closest('[data-testid="domain-row"]')?.textContent ?? '',
  );

afterEach(cleanup);

describe('DomainsPage: paused sites', () => {
  it('shows the Paused badge on each paused row only', async () => {
    await show([1, 3]);
    const marked = badges();
    expect(marked).toHaveLength(2);
    expect(marked[0]).toContain('site2.example.com');
    expect(marked[1]).toContain('site4.example.com');
  });

  it('shows the banner above the list when a site is paused', async () => {
    await show([1, 3]);
    expect(pageText()).toContain('Your plan has 2 sites. 2 sites are paused.');
  });

  it('shows no badge and no banner when no site is paused', async () => {
    await show([]);
    expect(badges()).toHaveLength(0);
    expect(pageText()).not.toContain('are paused');
  });
});

describe('DomainsPage: the list', () => {
  const SITES = rows([], 3).map((s, i) => ({
    ...s,
    verificationStatus: ['verified', 'pending', 'failed'][i],
    latestScore: [91, null, 40][i],
  }));
  const list = (answer: Reply) => {
    stubFetch({ ...csrf, '/api/domains': answer });
    return render(<DomainsPage />);
  };
  const texts = () =>
    [...document.querySelectorAll('[data-testid="domain-row"]')].map((r) => r.textContent ?? '');

  it('shows the score and the state of each site, and links it', async () => {
    await list({ body: { domains: SITES } });
    expect([...document.querySelectorAll('h1')].map((h) => h.textContent)).toEqual(['Sites']);
    const [first, second, third] = texts();
    expect(first).toContain('91');
    expect(first).toMatch(/Verified/);
    expect(second).toContain('No score');
    expect(second).toContain('Not verified');
    expect(third).toContain('Verification failed');
    const link = document.querySelector('[data-testid="domain-row"] a');
    expect(link?.getAttribute('href')).toBe(`/dashboard/domains/${SITES[0].id}`);
    expect(buttonByName(`Verify ${SITES[0].hostname}`)).toBeUndefined();
    expect(buttonByName(`Verify ${SITES[1].hostname}`)).toBeDefined();
  });

  it('offers the first site, or a page scan, when there is none', async () => {
    await list({ body: { domains: [] } });
    expect(pageText()).toContain('You have no sites yet');
    const buttons = [...document.querySelectorAll('button')].filter((b) =>
      b.textContent?.includes('Add a site'),
    );
    expect(buttons).toHaveLength(1);
    const scans = [...document.querySelectorAll('a')].find(
      (a) => a.textContent === 'Scan one page',
    );
    expect(scans?.getAttribute('href')).toBe('/dashboard/scans');
  });

  it('says so when the list does not load', async () => {
    await list({ status: 500, body: {} });
    expect(document.querySelector('[role="alert"]')?.textContent).toContain(
      'We could not load your sites',
    );
    expect(pageText()).not.toContain('You have no sites yet');
    expect(buttonByName('Try again')).toBeDefined();
  });
});

describe('DomainsPage: Cloudflare connections', () => {
  it('gets every site of the account, to name the linked ones', async () => {
    await show([1], 2);
    expect(document.querySelector('[data-testid="cloudflare"]')?.textContent).toBe(
      'site1.example.com site2.example.com',
    );
  });
});

describe('DomainsPage: Add button limit', () => {
  const FUTURE = new Date(Date.now() + 3 * 86_400_000).toISOString();

  it('opens the add dialog when paused sites leave a free place', async () => {
    account.plan = 'pro3';
    account.trialEndsAt = null;
    await show([1, 3]); // 4 sites, 2 paused: 2 active under a limit of 3
    await click(buttonByName('Add a site'));
    expect(pageText()).toContain('ADD MODAL OPEN');
    expect(pageText()).not.toContain('UPGRADE PROMPT OPEN');
  });

  it('opens the prompt when the active sites fill the plan', async () => {
    account.plan = 'pro3';
    account.trialEndsAt = null;
    await show([], 3);
    await click(buttonByName('Add a site'));
    expect(pageText()).toContain('UPGRADE PROMPT OPEN');
  });

  it('stops an Agency trial at 10 active sites, as the server does', async () => {
    account.plan = 'agency25';
    account.trialEndsAt = FUTURE;
    await show([], 10);
    await click(buttonByName('Add a site'));
    expect(pageText()).toContain('UPGRADE PROMPT OPEN');
  });

  it('lets an Agency account past the trial add the 11th site', async () => {
    account.plan = 'agency25';
    account.trialEndsAt = new Date(Date.now() - 86_400_000).toISOString();
    await show([], 10);
    await click(buttonByName('Add a site'));
    expect(pageText()).toContain('ADD MODAL OPEN');
  });
});

describe('DomainsPage: client column and filter', () => {
  const ACME = { id: 'c1', name: 'Acme' };
  const NORTHWIND = { id: 'c2', name: 'Northwind' };

  async function showClients() {
    stubFetch({
      ...csrf,
      '/api/domains': {
        body: {
          domains: [
            { ...rows([], 4)[0], client: ACME },
            { ...rows([], 4)[1], client: ACME },
            { ...rows([], 4)[2], client: NORTHWIND },
            { ...rows([], 4)[3], client: null },
          ],
        },
      },
      '/api/polar/subscription': {
        body: { subscription: null, siteLimit: 10, sites: { active: 4, paused: 0 } },
      },
    });
    await render(<DomainsPage />);
  }
  const shown = () =>
    [...document.querySelectorAll('[data-testid="domain-row"]')].map((r) => r.textContent ?? '');

  it('shows the client of each site in its row', async () => {
    await showClients();
    const [first, , third, fourth] = shown();
    expect(first).toContain('Acme');
    expect(third).toContain('Northwind');
    expect(fourth).toContain('No client');
  });

  it('links the client name of a site to its card on the Clients page', async () => {
    await showClients();
    const links = [...document.querySelectorAll('[data-testid="domain-client"] a')];
    expect(links.map((a) => a.getAttribute('href'))).toEqual([
      '/clients#client-c1',
      '/clients#client-c1',
      '/clients#client-c2',
    ]);
    expect(links[0].textContent).toBe('Acme');
  });

  it('renders no link for a site without a client', async () => {
    await showClients();
    const fourth = document.querySelectorAll('[data-testid="domain-row"]')[3];
    expect(fourth.querySelector('[data-testid="domain-client"]')?.textContent).toBe('No client');
    expect(fourth.querySelector('[data-testid="domain-client"] a')).toBeNull();
  });

  it('shows only the sites of the client picked in the filter', async () => {
    await showClients();
    await setValue(field('Client'), 'c1');
    const list = shown();
    expect(list).toHaveLength(2);
    expect(list.every((t) => t.includes('Acme'))).toBe(true);
  });

  it('shows the sites without a client for "No client"', async () => {
    await showClients();
    await setValue(field('Client'), 'none');
    const list = shown();
    expect(list).toHaveLength(1);
    expect(list[0]).toContain('site4.example.com');
  });

  it('offers All, each client and No client', async () => {
    await showClients();
    const options = [...field('Client').querySelectorAll('option')].map((o) => o.textContent);
    expect(options).toEqual(['All', 'Acme', 'Northwind', 'No client']);
  });

  it('goes back to All when the picked client leaves the list', async () => {
    await showClients();
    await setValue(field('Client'), 'c2');
    expect(shown()).toHaveLength(1);
    // The client Northwind is deleted: the next read of the list has no site of it.
    stubFetch({
      ...csrf,
      '/api/domains': {
        body: {
          domains: [
            { ...rows([], 4)[0], client: ACME },
            { ...rows([], 4)[2], client: null },
            { ...rows([], 4)[3], client: null },
          ],
        },
      },
      '/api/polar/subscription': {
        body: { subscription: null, siteLimit: 10, sites: { active: 3, paused: 0 } },
      },
    });
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange', { bubbles: true }));
    });
    await settle();
    expect(field('Client').value).toBe('all');
    expect(shown()).toHaveLength(3);
  });

  it('shows no filter when no site has a client', async () => {
    await show([]);
    expect(document.querySelector('select')).toBeNull();
    expect(pageText()).not.toContain('No client');
  });
});
