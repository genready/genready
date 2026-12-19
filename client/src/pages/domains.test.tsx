// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, pageText, render, stubFetch } from '../components/search-console/test-utils';
import { csrf } from '../components/ai-visibility/test-fixtures';
import { makeSites } from '../components/billing/test-fixtures';

vi.mock('@/hooks/use-usage', () => ({ useUsage: () => ({ data: { plan: 'pro3' } }) }));
vi.mock('../components/search-console/connections-panel', () => ({
  ConnectionsPanel: () => null,
}));
vi.mock('../components/add-domain-modal', () => ({ AddDomainModal: () => null }));
vi.mock('../components/domain-verification-modal', () => ({
  DomainVerificationModal: () => null,
}));
vi.mock('../components/domain-upgrade-prompt', () => ({ DomainUpgradePrompt: () => null }));

const { default: DomainsPage } = await import('./domains');

const rows = (paused: number[]) =>
  makeSites(4).map((s, i) => ({
    ...s,
    userId: 'u1',
    verificationStatus: 'verified',
    pausedAt: paused.includes(i) ? '2026-12-01T00:00:00.000Z' : null,
  }));

async function show(paused: number[]) {
  stubFetch({
    ...csrf,
    '/api/domains': { body: { domains: rows(paused) } },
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
