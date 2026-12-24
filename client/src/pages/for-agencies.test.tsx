import { describe, it, expect, vi } from 'vitest';
import { renderToString } from 'react-dom/server';
import { Router } from 'wouter';
import { PLANS, TRIAL_DAYS } from '@shared/plans';
import { CLIENT_USERS_PER_CLIENT } from '@shared/ee/agency';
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

describe('Agencies page plans', () => {
  const plans = html.slice(html.indexOf('Pro or Agency'), html.indexOf('Questions people ask'));

  it('prices both families from their smallest size', () => {
    expect(plans).toContain(`from $${PLANS.pro1.monthlyPrice}/mo`);
    expect(plans).toContain(`from $${PLANS.agency10.monthlyPrice}/mo`);
  });

  it('sells client sites, seats, client logins, the white-label PDF report and priority support on Agency', () => {
    expect(plans).toContain(
      `${PLANS.agency10.monitoredDomains} to ${PLANS.agency50.monitoredDomains} client sites`,
    );
    expect(plans).toContain(`${PLANS.agency10.seats} to ${PLANS.agency50.seats} seats`);
    expect(plans).toContain('Read-only client logins');
    expect(plans).toContain('White-label PDF report');
    expect(plans).toContain('Priority support');
  });

  it('states the client login limit and the seats from the code', () => {
    expect(html).toContain(`${CLIENT_USERS_PER_CLIENT} logins`);
    expect(html).toContain(
      `${PLANS.agency10.seats}, ${PLANS.agency25.seats} or ${PLANS.agency50.seats}, depending on the size`,
    );
  });

  it('never names the old Studio plan or an old price', () => {
    expect(html).not.toContain('Studio');
    expect(html).not.toContain('$149');
    expect(html).not.toContain('$299');
  });

  it('says every paid plan starts with a 7-day free trial and takes a card', () => {
    expect(html).toContain(`${TRIAL_DAYS}-day free trial`);
    expect(html).toContain(`The first charge is on day ${TRIAL_DAYS + 1}`);
    expect(html).not.toMatch(/14-day/);
  });
});

describe('Agencies page workflow', () => {
  it('has the AI bot visits and links to their page', () => {
    const workflow = html.slice(
      html.indexOf('How it fits a retainer'),
      html.indexOf('Your team and your clients'),
    );
    // Clients can have their own Cloudflare accounts.
    expect(workflow).toContain('Connect the client&#x27;s Cloudflare account, read-only.');
    expect(workflow).not.toContain('Connect Cloudflare once');
    expect(workflow).toContain('href="/ai-bot-visits"');
  });
});
