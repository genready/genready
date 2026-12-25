import { describe, it, expect } from 'vitest';
import {
  PLANS,
  PUBLIC_PLAN_NAMES,
  getDomainLimits,
  getSiteAnalysisPageCap,
  getPlanLimits,
  getEntitlements,
  hasFeature,
  PRIORITY_QUEUE_PLANS,
  PLAN_NAMES,
  PAID_PLAN_NAMES,
  PLAN_RANK,
  isPaidPlan,
  nextPlanUp,
  plansWithFeature,
  countUsersByPlan,
  ANON_SCANS_PER_DAY_PER_IP,
  SOLD_PAID_PLAN_NAMES,
  AGENCY_TRIAL_SITE_CAP,
  TRIAL_DAYS,
  effectiveSiteLimit,
  isUpgrade,
  planDisplayName,
  type PlanName,
} from '@shared/plans';

describe('plan structure after pivot', () => {
  it('exactly free and the six sold sizes are public', () => {
    expect([...PUBLIC_PLAN_NAMES].sort()).toEqual(
      ['agency10', 'agency25', 'agency50', 'free', 'pro1', 'pro3', 'pro5'].sort(),
    );
  });

  it('sells the six sizes at the approved prices', () => {
    const table: [PlanName, number, number, number, 'pro' | 'agency'][] = [
      ['pro1', 29, 290, 1, 'pro'],
      ['pro3', 49, 490, 3, 'pro'],
      ['pro5', 79, 790, 5, 'pro'],
      ['agency10', 199, 1990, 10, 'agency'],
      ['agency25', 449, 4490, 25, 'agency'],
      ['agency50', 799, 7990, 50, 'agency'],
    ];
    for (const [key, monthly, annual, sites, family] of table) {
      expect(PLANS[key].monthlyPrice).toBe(monthly);
      expect(PLANS[key].annualPrice).toBe(annual);
      expect(PLANS[key].monitoredDomains).toBe(sites);
      expect(PLANS[key].family).toBe(family);
      expect(PLANS[key].sold).toBe(true);
    }
    expect(PLANS.free.monthlyPrice).toBe(0);
    expect(PLANS.free.annualPrice).toBeNull();
  });

  it('annual price is ten months', () => {
    for (const key of SOLD_PAID_PLAN_NAMES) {
      expect(PLANS[key].annualPrice).toBe(PLANS[key].monthlyPrice * 10);
    }
  });

  it('keeps legacy keys working but unsold', () => {
    expect(PLANS.pro.sold).toBe(false);
    expect(PLANS.agency.sold).toBe(false);
    expect(PLANS.pro.monthlyPrice).toBe(29);
    expect(PLANS.agency.monthlyPrice).toBe(149);
    expect(hasFeature('agency', 'report.whiteLabel')).toBe(true);
    expect(PUBLIC_PLAN_NAMES).not.toContain('pro');
    expect(PUBLIC_PLAN_NAMES).not.toContain('agency');
  });

  it('labels come from the family', () => {
    expect(PLANS.pro3.label).toBe('Pro');
    expect(PLANS.agency25.label).toBe('Agency');
    expect(PLANS.agency.label).toBe('Agency');
  });

  it('trial constants', () => {
    expect(AGENCY_TRIAL_SITE_CAP).toBe(10);
    expect(TRIAL_DAYS).toBe(7);
  });

  it('free: 1 domain, 30 scans/day guardrail, 30-day history, 100 API calls', () => {
    const l = getPlanLimits('free');
    expect(l.monitoredDomains).toBe(1);
    expect(l.scansPerDayPerUser).toBe(30);
    expect(l.historyDays).toBe(30);
    expect(l.apiCallsPerMonth).toBe(100);
    expect(l.siteAnalysisPageCap).toBe(10);
  });

  it('legacy pro: 3 domains, weekly site analyses, 15 scheduled scans, 2000 API, no guardrail', () => {
    const l = getPlanLimits('pro');
    expect(l.monitoredDomains).toBe(3);
    expect(l.siteAnalysesPerMonth).toBe('weekly');
    expect(l.scheduledScans).toBe(15);
    expect(l.apiCallsPerMonth).toBe(2000);
    expect(l.scansPerDayPerUser).toBeNull();
    expect(l.historyDays).toBeNull();
    expect(l.siteAnalysisPageCap).toBe(1000);
  });

  it('legacy agency: 20 domains, 3 seats, 100 scheduled scans, 10000 API', () => {
    const l = getPlanLimits('agency');
    expect(l.monitoredDomains).toBe(20);
    expect(l.seats).toBe(3);
    expect(l.scheduledScans).toBe(100);
    expect(l.apiCallsPerMonth).toBe(10000);
    expect(l.siteAnalysisPageCap).toBe(5000);
    expect(l.historyDays).toBeNull();
  });

  it('agency50: 50 domains, 10 seats, 250 scheduled scans, 50000 API, agency features', () => {
    const l = getPlanLimits('agency50');
    expect(l.monitoredDomains).toBe(50);
    expect(l.seats).toBe(10);
    expect(l.scheduledScans).toBe(250);
    expect(l.apiCallsPerMonth).toBe(50000);
    expect(l.siteAnalysisPageCap).toBe(5000);
    expect(l.siteAnalysesPerMonth).toBe('weekly');
    expect(l.historyDays).toBeNull();
    expect([...getEntitlements('agency50')].sort()).toEqual([...getEntitlements('agency')].sort());
  });

  it('internal: unlimited domains, biggest page cap, no guardrail', () => {
    const l = getPlanLimits('internal');
    expect(l.monitoredDomains).toBeNull();
    expect(l.apiCallsPerMonth).toBeNull();
    expect(l.scheduledScans).toBeNull();
    expect(l.siteAnalysisPageCap).toBe(5000);
    expect(l.scansPerDayPerUser).toBeNull();
  });

  it('unknown plans fall back to free', () => {
    expect(getPlanLimits('starter').monitoredDomains).toBe(1); // starter no longer exists
    expect(getPlanLimits('business').monitoredDomains).toBe(1); // business no longer exists
  });
});

describe('plan domain limits', () => {
  it('lets a Free account add one site, without site analysis', () => {
    expect(PLANS.free.monitoredDomains).toBe(1);
    expect(PLANS.free.siteAnalysesPerMonth).toBe(0);
    expect(PLANS.free.scheduledScans).toBe(0);
  });

  it('free plan allows 1 monitored domain and no site analyses', () => {
    const limits = getDomainLimits('free');
    expect(limits.monitoredDomains).toBe(1);
    expect(limits.siteAnalysesPerMonth).toBe(0);
  });

  it('pro plan allows 3 domains and weekly site analyses', () => {
    expect(getDomainLimits('pro').monitoredDomains).toBe(3);
    expect(getDomainLimits('pro').siteAnalysesPerMonth).toBe('weekly');
  });

  it('agency plan allows 20 domains and weekly site analyses', () => {
    expect(getDomainLimits('agency').monitoredDomains).toBe(20);
    expect(getDomainLimits('agency').siteAnalysesPerMonth).toBe('weekly');
  });

  it('internal plan is unlimited', () => {
    expect(getDomainLimits('internal').monitoredDomains).toBe(null);
    expect(getDomainLimits('internal').siteAnalysesPerMonth).toBe(null);
  });

  it('unknown plan falls back to free', () => {
    expect(getDomainLimits('bogus').monitoredDomains).toBe(1);
  });
});

describe('getSiteAnalysisPageCap', () => {
  it('returns 10 for free plan', () => {
    expect(getSiteAnalysisPageCap('free')).toBe(10);
  });
  it('returns 1000 for pro plan', () => {
    expect(getSiteAnalysisPageCap('pro')).toBe(1000);
  });
  it('returns 5000 for agency plan', () => {
    expect(getSiteAnalysisPageCap('agency')).toBe(5000);
  });
  it('returns 5000 for internal plan', () => {
    expect(getSiteAnalysisPageCap('internal')).toBe(5000);
  });
  it('falls back to free cap on unknown plan', () => {
    expect(getSiteAnalysisPageCap('bogus')).toBe(10);
  });
});

describe('plan scheduledScans limits', () => {
  it('free plan has 0 scheduled scan slots', () => {
    expect(getPlanLimits('free').scheduledScans).toBe(0);
  });
  it('every paid plan has 5 scheduled scan slots per site', () => {
    for (const plan of PAID_PLAN_NAMES) {
      const l = getPlanLimits(plan);
      expect(l.scheduledScans).toBe((l.monitoredDomains ?? 0) * 5);
    }
  });
  it('internal plan has unlimited scheduled scan slots', () => {
    expect(getPlanLimits('internal').scheduledScans).toBe(null);
  });
  it('unknown plan falls back to 0 slots', () => {
    expect(getPlanLimits('bogus').scheduledScans).toBe(0);
  });
});

describe('history retention', () => {
  it('free retains 30 days, paid plans are unrestricted', () => {
    expect(getPlanLimits('free').historyDays).toBe(30);
    expect(getPlanLimits('pro').historyDays).toBeNull();
    expect(getPlanLimits('agency').historyDays).toBeNull();
    expect(getPlanLimits('internal').historyDays).toBeNull();
  });
});

describe('anonymous limit and fix checklist grants', () => {
  it('anonymous visitors get 3 scans a day per IP', () => {
    expect(ANON_SCANS_PER_DAY_PER_IP).toBe(3);
  });

  it('no plan carries a monthly fix checklist grant count', () => {
    for (const name of PLAN_NAMES) {
      expect(PLANS[name]).not.toHaveProperty('fullReportGrantsPerMonth');
      expect(getPlanLimits(name)).not.toHaveProperty('fullReportGrantsPerMonth');
    }
  });
});

// The admin card shows one slice per public plan and legacy key. A plan missing
// from the count drops out of the chart without an error.
describe('countUsersByPlan', () => {
  const ZERO_COUNTS = {
    free: 0,
    pro1: 0,
    pro3: 0,
    pro5: 0,
    agency10: 0,
    agency25: 0,
    agency50: 0,
    pro: 0,
    agency: 0,
  };

  it('counts every public plan and legacy key, with 0 for a plan nobody holds', () => {
    expect(
      countUsersByPlan([
        { plan: 'agency50', count: 2 },
        { plan: 'pro3', count: 5 },
        { plan: 'agency', count: 4 },
      ]),
    ).toEqual({ ...ZERO_COUNTS, pro3: 5, agency50: 2, agency: 4 });
  });

  it('leaves out internal, selfhost and unknown plan keys', () => {
    expect(
      countUsersByPlan([
        { plan: 'internal', count: 3 },
        { plan: 'selfhost', count: 2 },
        { plan: 'legacy', count: 1 },
      ]),
    ).toEqual(ZERO_COUNTS);
  });
});

describe('API allowances', () => {
  it('API allowances: free 100, Pro 2000, Agency 10000 / 25000 / 50000', () => {
    expect(getPlanLimits('free').apiCallsPerMonth).toBe(100);
    expect(getPlanLimits('pro').apiCallsPerMonth).toBe(2000);
    expect(getPlanLimits('agency').apiCallsPerMonth).toBe(10000);
    expect(getPlanLimits('agency10').apiCallsPerMonth).toBe(10000);
    expect(getPlanLimits('agency25').apiCallsPerMonth).toBe(25000);
    expect(getPlanLimits('agency50').apiCallsPerMonth).toBe(50000);
  });
});

describe('seats', () => {
  // Seats count the owner, the active team members and the open member invites.
  const SEATS: Record<string, number> = {
    agency10: 3,
    agency25: 5,
    agency50: 10,
    agency: 3,
    internal: 10,
  };

  it('gives each agency size its seats and every other plan 1 seat', () => {
    for (const plan of PLAN_NAMES) {
      expect(getPlanLimits(plan).seats, plan).toBe(SEATS[plan] ?? 1);
    }
  });
});

describe('feature entitlements', () => {
  it('free plan has no premium features', () => {
    expect(getEntitlements('free').size).toBe(0);
    expect(hasFeature('free', 'report.recommendations')).toBe(false);
  });

  it('pro plan unlocks recommendations, pdf export, monitoring, full API', () => {
    for (const key of [
      'report.recommendations',
      'report.fixChecklist',
      'report.fixArtifacts',
      'report.pdfExport',
      'monitoring.recurring',
      'monitoring.trends',
      'monitoring.alerts',
      'monitoring.fixVerification',
      'api.fullResponse',
    ] as const) {
      expect(hasFeature('pro', key)).toBe(true);
    }
    expect(hasFeature('pro', 'report.whiteLabel')).toBe(false);
    expect(hasFeature('pro', 'benchmark.competitive')).toBe(false);
  });

  it('agency plan is a superset of pro plus agency features', () => {
    for (const key of getEntitlements('pro')) {
      expect(hasFeature('agency', key)).toBe(true);
    }
    expect(hasFeature('agency', 'report.whiteLabel')).toBe(true);
  });

  it('paid plans start first in the scan queue, free does not', () => {
    expect(hasFeature('free', 'queue.priority')).toBe(false);
    expect(hasFeature('pro', 'queue.priority')).toBe(true);
    expect(hasFeature('agency', 'queue.priority')).toBe(true);
    expect([...PRIORITY_QUEUE_PLANS].sort()).toEqual(
      [
        'agency',
        'agency10',
        'agency25',
        'agency50',
        'internal',
        'pro',
        'pro1',
        'pro3',
        'pro5',
        'selfhost',
      ].sort(),
    );
  });

  it('daily Search Console history is a paid feature, free does not have it', () => {
    expect(hasFeature('free', 'searchConsole.history')).toBe(false);
    expect(hasFeature('pro', 'searchConsole.history')).toBe(true);
    expect(hasFeature('agency', 'searchConsole.history')).toBe(true);
    expect(hasFeature('agency50', 'searchConsole.history')).toBe(true);
    expect(hasFeature('internal', 'searchConsole.history')).toBe(true);
  });

  it('internal plan has every feature a customer can buy', () => {
    for (const key of getEntitlements('agency')) {
      expect(hasFeature('internal', key)).toBe(true);
    }
  });

  // These keys are reserved for features that are not built. Granting one
  // would let an entitlement check (or a pricing row derived from it) promise
  // something the product cannot do.
  it('no plan grants a feature that is not built yet', () => {
    for (const plan of PLAN_NAMES) {
      expect(hasFeature(plan, 'benchmark.competitive')).toBe(false);
    }
  });

  it('every paid plan has the AI bot visits, also the legacy keys, and free does not', () => {
    for (const plan of PLAN_NAMES) {
      expect(hasFeature(plan, 'analytics.aiBots'), plan).toBe(plan !== 'free');
    }
    expect([...plansWithFeature('analytics.aiBots')].sort()).toEqual(
      [...SOLD_PAID_PLAN_NAMES].sort(),
    );
  });

  it('every paid plan grants AI visibility tracking, free does not', () => {
    for (const plan of ['pro', 'pro1', 'agency', 'agency10', 'agency50', 'internal'] as const) {
      expect(hasFeature(plan, 'tracking.citations')).toBe(true);
    }
    expect(hasFeature('free', 'tracking.citations')).toBe(false);
  });

  it('unknown plan falls back to free (no features)', () => {
    expect(getEntitlements('bogus').size).toBe(0);
    expect(getEntitlements(null).size).toBe(0);
  });
});

describe('PLANS shape', () => {
  it('display.reports is Unlimited for every plan', () => {
    for (const key of Object.keys(PLANS) as (keyof typeof PLANS)[]) {
      expect(PLANS[key].display.reports).toBe('Unlimited');
    }
  });
});

describe('paid plan helpers', () => {
  it('lists sold paid plans by sites', () => {
    const sold = ['pro1', 'pro3', 'pro5', 'agency10', 'agency25', 'agency50'];
    expect(SOLD_PAID_PLAN_NAMES).toEqual(sold);
    expect(PAID_PLAN_NAMES).toEqual(sold);
  });

  it('isPaidPlan is true for every plan with a price, legacy keys included', () => {
    for (const key of ['pro1', 'pro3', 'pro5', 'agency10', 'agency25', 'agency50']) {
      expect(isPaidPlan(key)).toBe(true);
    }
    expect(isPaidPlan('pro')).toBe(true);
    expect(isPaidPlan('agency')).toBe(true);
    expect(isPaidPlan('free')).toBe(false);
    expect(isPaidPlan('internal')).toBe(false);
    expect(isPaidPlan(null)).toBe(false);
    expect(isPaidPlan(undefined)).toBe(false);
    expect(isPaidPlan('business')).toBe(false);
  });

  it('PLAN_RANK orders plans by what they include', () => {
    expect(PLAN_RANK).toEqual({
      free: 0,
      pro1: 1,
      pro: 2,
      pro3: 2,
      pro5: 3,
      agency10: 4,
      agency: 5,
      agency25: 6,
      agency50: 7,
      internal: 8,
      selfhost: 3,
    });
  });

  it('walks up by size', () => {
    expect(nextPlanUp('free')).toBe('pro1');
    expect(nextPlanUp(null)).toBe('pro1');
    expect(nextPlanUp('pro1')).toBe('pro3');
    expect(nextPlanUp('pro5')).toBe('agency10');
    expect(nextPlanUp('agency25')).toBe('agency50');
    expect(nextPlanUp('agency50')).toBeNull();
    expect(nextPlanUp('pro')).toBe('pro5'); // legacy pro has 3 sites
    expect(nextPlanUp('agency')).toBe('agency25'); // legacy agency has 20 sites
    expect(nextPlanUp('internal')).toBeNull();
  });
});

describe('plan limits by size', () => {
  it('scales limits by size', () => {
    expect(PLANS.pro3.scheduledScans).toBe(15);
    expect(PLANS.agency25.apiCallsPerMonth).toBe(25000);
    expect(PLANS.pro5.apiCallsPerMonth).toBe(2000);
    expect(PLANS.agency10.siteAnalysisPageCap).toBe(5000);
    expect(PLANS.pro1.siteAnalysisPageCap).toBe(1000);
  });
});

describe('planDisplayName', () => {
  it('adds the site count to a sized plan', () => {
    expect(planDisplayName('pro1')).toBe('Pro 1 site');
    expect(planDisplayName('pro5')).toBe('Pro 5 sites');
    expect(planDisplayName('agency25')).toBe('Agency 25 sites');
    expect(planDisplayName('pro')).toBe('Pro 3 sites');
    expect(planDisplayName('agency')).toBe('Agency 20 sites');
  });

  it('keeps the plain label for free and internal, and falls back to Free', () => {
    expect(planDisplayName('free')).toBe('Free');
    expect(planDisplayName('internal')).toBe('Internal');
    expect(planDisplayName(null)).toBe('Free');
    expect(planDisplayName('bogus')).toBe('Free');
  });
});

describe('effectiveSiteLimit', () => {
  const now = new Date('2026-12-19T12:00:00Z');
  const tomorrow = new Date(now.getTime() + 86400000);
  const yesterday = new Date(now.getTime() - 86400000);

  it('caps an agency trial at 10 sites', () => {
    expect(effectiveSiteLimit('agency25', tomorrow, now)).toBe(10);
    expect(effectiveSiteLimit('agency50', tomorrow, now)).toBe(10);
    expect(effectiveSiteLimit('agency25', yesterday, now)).toBe(25);
    expect(effectiveSiteLimit('agency25', null, now)).toBe(25);
    expect(effectiveSiteLimit('agency10', tomorrow, now)).toBe(10);
  });

  it('does not cap a Pro trial or other plans', () => {
    expect(effectiveSiteLimit('pro5', tomorrow, now)).toBe(5);
    expect(effectiveSiteLimit('internal', null, now)).toBeNull();
    expect(effectiveSiteLimit('free', null, now)).toBe(1);
    expect(effectiveSiteLimit(undefined, null, now)).toBe(1);
  });
});

describe('isUpgrade', () => {
  const at = (plan: PlanName, interval: 'month' | 'year') => ({ plan, interval });

  it('tells an upgrade from a downgrade', () => {
    expect(isUpgrade(at('pro3', 'month'), at('pro5', 'month'))).toBe(true);
    expect(isUpgrade(at('pro5', 'month'), at('pro3', 'month'))).toBe(false);
    expect(isUpgrade(at('pro3', 'month'), at('pro3', 'year'))).toBe(true);
    expect(isUpgrade(at('pro3', 'year'), at('pro3', 'month'))).toBe(false);
    expect(isUpgrade(at('pro5', 'year'), at('agency10', 'month'))).toBe(true);
    expect(isUpgrade(at('agency10', 'month'), at('pro5', 'year'))).toBe(false);
    expect(isUpgrade(at('pro3', 'month'), at('pro3', 'month'))).toBe(false);
  });
});

describe('plansWithFeature', () => {
  it('lists the public plans that include white-label, cheapest first', () => {
    expect(plansWithFeature('report.whiteLabel')).toEqual(['agency10', 'agency25', 'agency50']);
  });

  it('never lists internal', () => {
    expect(plansWithFeature('report.fixArtifacts')).not.toContain('internal');
  });
});

describe('selfhost: the plan of every user of a self-hosted copy', () => {
  it('has exactly the features of Pro, so no agency feature', () => {
    expect([...getEntitlements('selfhost')].sort()).toEqual([...getEntitlements('pro')].sort());
    expect(hasFeature('selfhost', 'analytics.aiBots')).toBe(true);
    expect(hasFeature('selfhost', 'report.whiteLabel')).toBe(false);
  });

  it('has no plan limits, 1 seat and the page cap that protects the machine', () => {
    expect(getPlanLimits('selfhost')).toEqual({
      monitoredDomains: null,
      seats: 1,
      apiCallsPerMonth: null,
      scheduledScans: null,
      siteAnalysesPerMonth: null,
      siteAnalysisPageCap: 5000,
      historyDays: null,
      scansPerDayPerUser: null,
    });
    // A trial that an old row still holds changes nothing.
    const now = new Date('2026-12-24T12:00:00Z');
    expect(effectiveSiteLimit('selfhost', new Date(now.getTime() + 86400000), now)).toBeNull();
  });

  it('has its own family and is not for sale', () => {
    expect(PLANS.selfhost).toMatchObject({
      family: 'selfhost',
      sold: false,
      monthlyPrice: null,
      annualPrice: null,
    });
    expect(isPaidPlan('selfhost')).toBe(false);
    expect(nextPlanUp('selfhost')).toBeNull();
    expect(planDisplayName('selfhost')).toBe('Self-hosted');
  });

  it('is in no list that the cloud shows or sells', () => {
    expect(PUBLIC_PLAN_NAMES).not.toContain('selfhost');
    expect(SOLD_PAID_PLAN_NAMES).not.toContain('selfhost');
    expect(plansWithFeature('analytics.aiBots')).not.toContain('selfhost');
    expect(countUsersByPlan([])).not.toHaveProperty('selfhost');
  });
});
