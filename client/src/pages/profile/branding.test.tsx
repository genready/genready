import { describe, it, expect, vi } from 'vitest';
import { renderToString } from 'react-dom/server';
import { Router } from 'wouter';
import ProfileBranding from './branding';

vi.mock('@/hooks/use-auth', () => ({ useAuth: () => ({ user: { plan: 'pro', role: 'user' } }) }));
vi.mock('@/hooks/use-branding', () => ({
  useBrandNameSave: () => ({}),
  useBrandLogoUpload: () => ({}),
  useBrandLogoRemove: () => ({}),
}));

const html = renderToString(
  <Router ssrPath="/profile/branding">
    <ProfileBranding />
  </Router>,
).replace(/<!-- -->/g, '');

// White-label is on the Agency family (keys agency10, agency25, agency50, and the
// legacy key agency). The upsell names the family once, by label, so a rename never leaves it stale.
describe('Branding page for a plan without white-label', () => {
  it('names the plan that includes white-label, once', () => {
    expect(html).toContain('Available on the Agency plans');
  });

  it('links to pricing without naming a single plan', () => {
    expect(html).toContain('See plans');
    expect(html).not.toContain('Upgrade to Agency');
  });
});
