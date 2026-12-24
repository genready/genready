import { beforeEach, describe, it, expect, vi } from 'vitest';
import { renderToString } from 'react-dom/server';
import { Router } from 'wouter';
import ProfileBranding from './branding';

const auth = { user: { plan: 'pro', role: 'user' } };
vi.mock('@/hooks/use-auth', () => ({ useAuth: () => auth }));
vi.mock('@/hooks/use-branding', () => ({
  useBrandNameSave: () => ({}),
  useBrandLogoUpload: () => ({}),
  useBrandLogoRemove: () => ({}),
}));

const page = (plan: string, role: string) => {
  auth.user = { plan, role };
  return renderToString(
    <Router ssrPath="/profile/branding">
      <ProfileBranding />
    </Router>,
  ).replace(/<!-- -->/g, '');
};

// White-label is on the Agency family (keys agency10, agency25, agency50, and the
// legacy key agency). The upsell names the family once, by label, so a rename never leaves it stale.
describe('Branding page for a plan without white-label', () => {
  let html = '';
  beforeEach(() => {
    html = page('pro', 'user');
  });

  it('names the plan that includes white-label, once', () => {
    expect(html).toContain('Available on the Agency plans');
  });

  it('links to pricing without naming a single plan', () => {
    expect(html).toContain('See plans');
    expect(html).not.toContain('Upgrade to Agency');
  });
});

describe('who can change the branding', () => {
  const LOCKED = 'Available on the Agency plans';

  it.each([
    ['agency10', 'user'],
    ['free', 'admin'],
    ['pro1', 'admin'],
  ])('is open for the plan %s with the role %s', (plan, role) => {
    expect(page(plan, role)).not.toContain(LOCKED);
  });

  it.each(['user', 'admin'])('is closed in a self-hosted copy for the role %s', (role) => {
    expect(page('selfhost', role)).toContain(LOCKED);
  });
});
