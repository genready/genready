import { describe, it, expect, vi } from 'vitest';
import { renderToString } from 'react-dom/server';
import { Router } from 'wouter';
import {
  PDF_EXPORTS_PER_HOUR,
  PLANS,
  PUBLIC_PLAN_NAMES,
  SOLD_PAID_PLAN_NAMES,
  TRIAL_DAYS,
  hasFeature,
  planDisplayName,
} from '@shared/plans';
import { CLIENT_USERS_PER_CLIENT } from '@shared/ee/agency';
import { BRIEFS_PER_MONTH } from '@shared/aiGaps';
import { MAX_TRACK_PROMPTS } from '@shared/aiTracking';
import Pricing from './pricing';
import { comparisonData } from '@/components/pricing/pricing-content';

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

function card(family: string): string {
  const at = html.indexOf(`data-testid="plan-card-${family}"`);
  expect(at).toBeGreaterThan(0);
  return html.slice(
    at,
    html.indexOf('data-testid="plan-card-', at + 10) > 0
      ? html.indexOf('data-testid="plan-card-', at + 10)
      : limitsAt,
  );
}

describe('Pricing page', () => {
  it('shows three cards: Free, Pro and Agency', () => {
    expect(cards.match(/data-testid="plan-card-/g)).toHaveLength(3);
    for (const name of ['Free', 'Pro', 'Agency']) expect(cards).toContain(name);
  });

  it('shows the middle Pro size and the smallest Agency size first, at their plan prices', () => {
    expect(card('pro')).toContain(`$${PLANS.pro3.monthlyPrice}`);
    expect(card('agency')).toContain(`$${PLANS.agency10.monthlyPrice}`);
  });

  it('offers every sold size in a size switch, read from the plan table', () => {
    for (const key of SOLD_PAID_PLAN_NAMES) {
      const sites = PLANS[key].monitoredDomains;
      expect(card(PLANS[key].family)).toContain(
        `${sites} ${sites === 1 ? 'site' : 'sites'}</button>`,
      );
    }
  });

  it('has one Monthly / Annual switch for the page', () => {
    expect(cards).toContain('>Monthly</button>');
    expect(cards).toContain('>Annual, 2 months free</button>');
    expect(cards.match(/Annual, 2 months free/g)).toHaveLength(1);
  });

  it('never shows a legacy plan, a Studio plan or an old price', () => {
    expect(html).not.toContain('Studio');
    expect(html).not.toContain('$149');
    expect(html).not.toContain('$299');
    expect(html).not.toContain('20 sites');
  });

  it('states the site count on every card', () => {
    expect(card('pro')).toContain(
      `${PLANS.pro3.monitoredDomains} sites, each with one site scan per week`,
    );
    expect(card('agency')).toContain(`${PLANS.agency10.monitoredDomains} client sites`);
  });

  it('puts the 7-day trial on both paid buttons and the card terms under them', () => {
    for (const family of ['pro', 'agency']) {
      expect(card(family)).toContain(`Start ${TRIAL_DAYS}-day free trial`);
      expect(card(family)).toContain(
        `Card needed. The first charge is on day ${TRIAL_DAYS + 1}. Cancel before and you pay nothing.`,
      );
    }
    expect(card('free')).not.toContain('free trial');
  });

  it('lists client sites, seats, client logins, the white-label PDF report and priority support on Agency', () => {
    const agency = card('agency');
    expect(agency).toContain('White-label PDF report');
    expect(agency).toContain('Priority support');
    expect(agency).toContain(`${PLANS.agency10.seats} seats`);
    expect(agency).toContain('Read-only client logins');
  });

  it('reads the seats, client logins, client report and PDF hour limit rows from the code', () => {
    const rows = comparisonData('USD').flatMap((g) => g.rows);
    const row = (label: string) => rows.find((r) => r.label === label)?.values;
    expect(row('Seats (you and your colleagues)')).toEqual(
      PUBLIC_PLAN_NAMES.map((k) => String(PLANS[k].seats)),
    );
    expect(row('Read-only client logins')).toEqual(
      PUBLIC_PLAN_NAMES.map((k) =>
        PLANS[k].family === 'agency' ? `${CLIENT_USERS_PER_CLIENT} for each client` : false,
      ),
    );
    expect(row('Client report (one PDF for each client)')).toEqual(
      PUBLIC_PLAN_NAMES.map((k) => PLANS[k].family === 'agency'),
    );
    expect(row('PDF exports an hour (all PDF reports together)')).toEqual(
      PUBLIC_PLAN_NAMES.map((k) => (PLANS[k].monthlyPrice ? String(PDF_EXPORTS_PER_HOUR) : false)),
    );
  });

  it('ticks priority support for the Agency sizes only in the comparison table', () => {
    const row = comparisonData('USD')
      .flatMap((g) => g.rows)
      .find((r) => r.label === 'Priority support');
    expect(row?.values).toEqual(PUBLIC_PLAN_NAMES.map((k) => PLANS[k].family === 'agency'));
  });

  it('gives Pro standard email support and Agency priority email support', () => {
    for (const k of SOLD_PAID_PLAN_NAMES) {
      expect(PLANS[k].display.support).toBe(
        PLANS[k].family === 'agency' ? 'Priority email' : 'Email',
      );
    }
  });

  // The page HTML is cached and served to everyone: nothing may depend on who is signed in.
  it('renders the signed-out buttons on the server, never "Change plan"', () => {
    const markup = cards.slice(cards.indexOf('data-testid="plan-card-free"'));
    expect(markup).not.toContain('Change plan');
    expect(html).not.toContain('/profile/billing');
    expect(html).not.toContain('Your plan:');
    // trialUsed only changes the buttons after mount: the server shows the trial.
    expect(html).not.toContain('Billed today');
    expect(cards).not.toMatch(/>Start (Pro|Agency) \d+ sites?</);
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
    expect(limits).toContain(PLANS.pro5.siteAnalysisPageCap.toLocaleString('en-US'));
    expect(limits).toContain(PLANS.agency50.siteAnalysisPageCap.toLocaleString('en-US'));
    expect(limits).toContain(String(PLANS.agency50.scheduledScans));
  });

  it('names each plan by its size in the limits table, so no two columns share a name', () => {
    const head = limits.slice(0, limits.indexOf('</thead>'));
    const names = [...head.matchAll(/<th[^>]*>(.*?)<\/th>/g)].map((m) => m[1]).slice(1);
    expect(names).toEqual(PUBLIC_PLAN_NAMES.map((k) => planDisplayName(k)));
    expect(new Set(names).size).toBe(names.length);
  });

  it('lists the monthly and yearly price of every paid plan in the limits table', () => {
    for (const key of SOLD_PAID_PLAN_NAMES) {
      expect(limits).toContain(`$${PLANS[key].monthlyPrice}`);
      expect(limits).toContain(`$${PLANS[key].annualPrice.toLocaleString('en-US')}`);
    }
  });

  it('says every paid plan starts with a 7-day free trial, not 14', () => {
    expect(html).toContain(`Paid plans start with a ${TRIAL_DAYS}-day free trial`);
    expect(html).not.toMatch(/14-day (free )?trial/);
  });

  it('offers every sold plan in the JSON-LD under its sized name at its own price', () => {
    const usd = jsonLdOffers().filter((o) => o.priceCurrency === 'USD');
    expect(usd.map((o) => [o.name, o.price])).toEqual(
      PUBLIC_PLAN_NAMES.map((k) => [planDisplayName(k), String(PLANS[k].monthlyPrice)]),
    );
    const names = usd.map((o) => o.name);
    expect(new Set(names).size).toBe(names.length);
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
    // One "Every scan" cell for each public plan.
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
    const at = html.indexOf('Google numbers on the site page');
    expect(at).toBeGreaterThan(0);
    const row = html.slice(at, html.indexOf('</tr>', at));
    expect(row.split('Google AI totals (28 days)').length - 1).toBe(1);
    expect(row.split('Search Console history and fix before/after').length - 1).toBe(
      PUBLIC_PLAN_NAMES.length - 1,
    );
  });
});

describe('Pricing page: AI bot visits', () => {
  it('sells them on the Pro card, and Agency has everything in Pro', () => {
    expect(card('pro')).toContain('AI bot visits from Cloudflare');
    expect(card('agency')).toContain('Everything in Pro');
    expect(card('free')).not.toContain('AI bot visits');
  });

  it('has one comparison row, read from the plan features', () => {
    const row = comparisonData('USD')
      .flatMap((g) => g.rows)
      .find((r) => r.label.startsWith('AI bots that came or were refused'));
    expect(row?.values).toEqual(PUBLIC_PLAN_NAMES.map((k) => hasFeature(k, 'analytics.aiBots')));
    expect(row?.values).toEqual(PUBLIC_PLAN_NAMES.map((k) => k !== 'free'));
  });
});

describe('Pricing page: AI visibility', () => {
  it('sells it on the Pro card, and Agency has everything in Pro', () => {
    expect(card('pro')).toContain('AI visibility');
    expect(card('free')).not.toContain('AI visibility');
  });

  it('states the limits of the code, for the plans that have the feature', () => {
    const rows = comparisonData('USD').find((g) => g.category === 'AI visibility')!.rows;
    const paid = PUBLIC_PLAN_NAMES.map((key) => hasFeature(key, 'tracking.citations'));
    for (const { values } of rows) expect(values.map((value) => value !== false)).toEqual(paid);
    expect(limits).toContain(`Up to ${MAX_TRACK_PROMPTS} for each site`);
    expect(limits).toContain(`${BRIEFS_PER_MONTH} for each site in a month`);
  });
});

describe('Pricing page and the plan of a self-hosted copy', () => {
  it('names it nowhere: not on the page and not in the structured data', () => {
    expect(html.toLowerCase()).not.toMatch(/self-?host/);
  });
});
