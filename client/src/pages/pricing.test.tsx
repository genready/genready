import { describe, it, expect, vi } from 'vitest';
import { renderToString } from 'react-dom/server';
import { Router } from 'wouter';
import { PLANS, PUBLIC_PLAN_NAMES } from '@shared/plans';
import Pricing from './pricing';

vi.mock('@/components/header', () => ({ Header: () => null }));
vi.mock('@/components/footer', () => ({ Footer: () => null }));
vi.mock('@/hooks/use-auth', () => ({ useAuth: () => ({ user: null }) }));
vi.mock('@/hooks/use-embedded-checkout', () => ({
  useEmbeddedCheckout: () => ({ openCheckout: vi.fn(), loading: null }),
}));
vi.mock('@/hooks/use-billing-portal', () => ({
  useBillingPortal: () => ({ openPortal: vi.fn(), isLoading: false }),
}));

const html = renderToString(
  <Router ssrPath="/pricing">
    <Pricing />
  </Router>,
).replace(/<!-- -->/g, '');

// The plan cards end where the limits section starts.
const limitsAt = html.indexOf('id="fair-use"');
const cards = html.slice(0, limitsAt);
const limits = html.slice(limitsAt, html.indexOf('</section>', limitsAt));

function jsonLdOffers(): Array<{ name: string; price: string; priceCurrency: string }> {
  const blocks = [...html.matchAll(/<script type="application\/ld\+json"[^>]*>(.*?)<\/script>/gs)];
  for (const [, body] of blocks) {
    const data = JSON.parse(body);
    if (data['@type'] === 'Product') return data.offers;
  }
  return [];
}

describe('Pricing page', () => {
  it('shows a card for each public plan with its price', () => {
    for (const name of ['Free', 'Pro', 'Studio', 'Agency']) expect(cards).toContain(name);
    for (const price of ['$29', '$149', '$299']) expect(cards).toContain(price);
  });

  it('states the site count on every card', () => {
    expect(cards).toContain('1 site');
    expect(cards).toContain('3 sites');
    expect(cards).toContain('20 client sites');
    expect(cards).toContain('50 client sites');
  });

  // Plan cards compare sites and features. Page caps and credit numbers are
  // in the limits section, so a buyer is not asked to read two kinds of number.
  it('keeps page caps and credit numbers off the cards', () => {
    expect(limitsAt).toBeGreaterThan(0);
    for (const s of ['1,000 pages', '5,000 pages', 'API/MCP calls', '2,000', '10,000', '25,000']) {
      expect(cards).not.toContain(s);
    }
  });

  it('lists every plan limit in the limits section', () => {
    for (const key of PUBLIC_PLAN_NAMES) {
      const p = PLANS[key];
      expect(limits).toContain(String(p.monitoredDomains));
      expect(limits).toContain((p.apiCallsPerMonth ?? 0).toLocaleString('en-US'));
    }
    expect(limits).toContain(PLANS.pro.siteAnalysisPageCap.toLocaleString('en-US'));
    expect(limits).toContain(PLANS.agency50.siteAnalysisPageCap.toLocaleString('en-US'));
    expect(limits).toContain(String(PLANS.agency50.scheduledScans));
  });

  // D6: both agency plans start with a 14-day trial in Polar.
  it('says the agency plans start with a 14-day free trial', () => {
    expect(html).toContain('Studio and Agency start with a 14-day free trial');
  });

  it('offers every public plan in the JSON-LD at its plan price', () => {
    const usd = jsonLdOffers().filter((o) => o.priceCurrency === 'USD');
    expect(usd.map((o) => o.name)).toEqual(PUBLIC_PLAN_NAMES.map((k) => PLANS[k].label));
    for (const key of PUBLIC_PLAN_NAMES) {
      const offer = usd.find((o) => o.name === PLANS[key].label);
      expect(offer?.price).toBe(String(PLANS[key].monthlyPrice));
    }
  });

  // E2: a signed-in Free user gets the fix checklist on every scan, so the
  // monthly "3 fix checklists" wording must be gone from the page.
  it('says Free gets the fix checklist on every scan, with no monthly count', () => {
    expect(cards).toContain('Fix checklist on every scan');
    expect(html).not.toContain('fix checklists a month');
    expect(html).not.toContain('3 fix checklists');
    // The checklist is free after signup, so no copy may sell it as an upgrade.
    expect(html).not.toMatch(/upgrade for fix/i);
    expect(html).not.toMatch(/fix recommendations/i);
  });

  it('shows the same fix checklist value for Free and Pro in the comparison table', () => {
    const rowAt = html.indexOf('>Fix checklist<');
    expect(rowAt).toBeGreaterThan(0);
    const rowEnd = html.indexOf('</tr>', rowAt);
    const row = html.slice(rowAt, rowEnd);
    // One "Every scan" cell for each of the four public plans.
    expect(row.split('Every scan').length - 1).toBe(PUBLIC_PLAN_NAMES.length);
    expect(row).not.toContain('/mo');
  });

  it('describes the Free tier in the JSON-LD without a monthly checklist count', () => {
    const free = jsonLdOffers().find((o: any) => o.name === 'Free') as any;
    expect(free.description).toContain('fix checklist on every scan');
    expect(free.description).not.toContain('a month');
  });
});

describe('Pricing page: Search Console', () => {
  it('lists Google AI totals for Free and history with fix before/after for paid plans', () => {
    expect(cards).toContain('Google AI totals (28 days)');
    expect(cards).toContain('Search Console history and fix before/after');
  });

  it('shows one comparison row: Free gets the totals, every paid plan the history', () => {
    const at = html.indexOf('Google numbers on the domain dashboard');
    expect(at).toBeGreaterThan(0);
    const row = html.slice(at, html.indexOf('</tr>', at));
    expect(row.split('Google AI totals (28 days)').length - 1).toBe(1);
    expect(row.split('Search Console history and fix before/after').length - 1).toBe(
      PUBLIC_PLAN_NAMES.length - 1,
    );
  });
});
