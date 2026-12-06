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

// White-label is on Studio (key agency) and Agency (key agency50). The
// upsell names both by label, so a rename of the plans never leaves it stale.
describe('Branding page for a plan without white-label', () => {
  it('names both plans that include white-label', () => {
    expect(html).toContain('Available on the Studio and Agency plans');
  });

  it('links to pricing without naming a single plan', () => {
    expect(html).toContain('See plans');
    expect(html).not.toContain('Upgrade to Agency');
  });
});
