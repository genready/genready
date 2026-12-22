import { describe, expect, it } from 'vitest';
import type { AccountView } from '@shared/ee/agency';
import { showBillingLink, showTeamLink } from './account-nav';

const view = (over: Partial<AccountView>): AccountView => ({
  role: 'owner',
  plan: 'agency10',
  off: false,
  agencyName: null,
  clientId: null,
  clientName: null,
  ...over,
});

describe('showTeamLink', () => {
  it('shows Team to an owner and a member on an Agency plan', () => {
    expect(showTeamLink(view({ role: 'owner' }))).toBe(true);
    expect(showTeamLink(view({ role: 'member' }))).toBe(true);
  });
  it('hides Team from a client user, on other plans and without an account', () => {
    expect(showTeamLink(view({ role: 'client' }))).toBe(false);
    expect(showTeamLink(view({ plan: 'pro3' }))).toBe(false);
    expect(showTeamLink(null)).toBe(false);
  });
});

describe('showBillingLink', () => {
  it('hides Billing from a member only', () => {
    expect(showBillingLink(view({ role: 'member' }))).toBe(false);
    expect(showBillingLink(view({ role: 'owner' }))).toBe(true);
    expect(showBillingLink(null)).toBe(true);
  });
});
