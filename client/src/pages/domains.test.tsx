// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  buttonByName,
  cleanup,
  click,
  pageText,
  render,
  stubFetch,
} from '../components/search-console/test-utils';
import { csrf } from '../components/ai-visibility/test-fixtures';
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

describe('DomainsPage: Add button limit', () => {
  const FUTURE = new Date(Date.now() + 3 * 86_400_000).toISOString();

  it('opens the add dialog when paused sites leave a free place', async () => {
    account.plan = 'pro3';
    account.trialEndsAt = null;
    await show([1, 3]); // 4 sites, 2 paused: 2 active under a limit of 3
    await click(buttonByName('Analyze a full site'));
    expect(pageText()).toContain('ADD MODAL OPEN');
    expect(pageText()).not.toContain('UPGRADE PROMPT OPEN');
  });

  it('opens the prompt when the active sites fill the plan', async () => {
    account.plan = 'pro3';
    account.trialEndsAt = null;
    await show([], 3);
    await click(buttonByName('Analyze a full site'));
    expect(pageText()).toContain('UPGRADE PROMPT OPEN');
  });

  it('stops an Agency trial at 10 active sites, as the server does', async () => {
    account.plan = 'agency25';
    account.trialEndsAt = FUTURE;
    await show([], 10);
    await click(buttonByName('Analyze a full site'));
    expect(pageText()).toContain('UPGRADE PROMPT OPEN');
  });

  it('lets an Agency account past the trial add the 11th site', async () => {
    account.plan = 'agency25';
    account.trialEndsAt = new Date(Date.now() - 86_400_000).toISOString();
    await show([], 10);
    await click(buttonByName('Analyze a full site'));
    expect(pageText()).toContain('ADD MODAL OPEN');
  });
});
