import { describe, it, expect, vi } from 'vitest';
import { renderToString } from 'react-dom/server';
import { Router } from 'wouter';
import { PLANS } from '@shared/plans';
import ForAgencies from './for-agencies';

vi.mock('@/components/header', () => ({ Header: () => null }));
vi.mock('@/components/footer', () => ({ Footer: () => null }));
vi.mock('@/components/url-input-form', () => ({ UrlInputForm: () => null }));
vi.mock('@/components/signup-prompt-dialog', () => ({ SignupPromptDialog: () => null }));
vi.mock('@/components/upgrade-prompt-dialog', () => ({ UpgradePromptDialog: () => null }));
vi.mock('@/hooks/use-scan-launcher', () => ({
  useScanLauncher: () => ({ upgradePromptData: {} }),
}));

const html = renderToString(
  <Router ssrPath="/for-agencies">
    <ForAgencies />
  </Router>,
).replace(/<!-- -->/g, '');

// The hero figures are the first description list on the page.
const hero = html.slice(html.indexOf('<dl'), html.indexOf('</dl>'));

// D4: plan figures compare sites and features. Page caps live in the
// "Fair use" section of /pricing, not in a headline figure.
describe('Agencies page hero', () => {
  it('shows the site counts of the smallest and largest Agency plan', () => {
    expect(hero).toContain(`>${PLANS.agency10.monitoredDomains}<`);
    expect(hero).toContain(`>${PLANS.agency50.monitoredDomains}<`);
  });

  it('shows no page cap', () => {
    expect(hero).not.toContain('pages');
    expect(hero).not.toContain(PLANS.agency10.siteAnalysisPageCap.toLocaleString('en-US'));
  });
});
