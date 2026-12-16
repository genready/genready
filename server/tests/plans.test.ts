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
} from '@shared/plans';

describe('plan structure after pivot', () => {
  it('exactly free, pro, agency, agency50 are public', () => {
    expect([...PUBLIC_PLAN_NAMES].sort()).toEqual(['agency', 'agency50', 'free', 'pro']);
  });

  it('prices: free 0, pro 29, agency 149, agency50 299', () => {
    expect(PLANS.free.monthlyPrice).toBe(0);
    expect(PLANS.pro.monthlyPrice).toBe(29);
    expect(PLANS.agency.monthlyPrice).toBe(149);
    expect(PLANS.agency50.monthlyPrice).toBe(299);
  });

  it('labels: Free, Pro, Studio, Agency', () => {
    expect(PLANS.pro.label).toBe('Pro');
    expect(PLANS.agency.label).toBe('Studio');
    expect(PLANS.agency50.label).toBe('Agency');
  });

  it('free: 1 domain, 30 scans/day guardrail, 30-day history, 100 API calls', () => {
    const l = getPlanLimits('free');
    expect(l.monitoredDomains).toBe(1);
    expect(l.scansPerDayPerUser).toBe(30);
    expect(l.historyDays).toBe(30);
    expect(l.apiCallsPerMonth).toBe(100);
    expect(l.siteAnalysisPageCap).toBe(10);
  });

  it('pro: 3 domains, weekly site analyses, 15 scheduled scans, 2000 API, no guardrail', () => {
    const l = getPlanLimits('pro');
    expect(l.monitoredDomains).toBe(3);
    expect(l.siteAnalysesPerMonth).toBe('weekly');
    expect(l.scheduledScans).toBe(15);
    expect(l.apiCallsPerMonth).toBe(2000);
    expect(l.scansPerDayPerUser).toBeNull();
    expect(l.historyDays).toBeNull();
    expect(l.siteAnalysisPageCap).toBe(1000);
  });

  it('agency: 20 domains, 1 seat, 100 scheduled scans, 10000 API', () => {
    const l = getPlanLimits('agency');
    expect(l.monitoredDomains).toBe(20);
    expect(l.seats).toBe(1);
    expect(l.scheduledScans).toBe(100);
    expect(l.apiCallsPerMonth).toBe(10000);
    expect(l.siteAnalysisPageCap).toBe(5000);
    expect(l.historyDays).toBeNull();
  });

  it('agency50: 50 domains, 1 seat, 250 scheduled scans, 25000 API, agency features', () => {
    const l = getPlanLimits('agency50');
    expect(l.monitoredDomains).toBe(50);
    expect(l.seats).toBe(1);
    expect(l.scheduledScans).toBe(250);
    expect(l.apiCallsPerMonth).toBe(25000);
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

// The admin card shows one bar per public plan. A plan missing from the
// count drops out of the chart without an error.
describe('countUsersByPlan', () => {
  it('counts every public plan, with 0 for a plan nobody holds', () => {
    expect(
      countUsersByPlan([
        { plan: 'agency50', count: 2 },
        { plan: 'pro', count: 5 },
      ]),
    ).toEqual({ free: 0, pro: 5, agency: 0, agency50: 2 });
  });

  it('leaves out internal and unknown plan keys', () => {
    expect(
      countUsersByPlan([
        { plan: 'internal', count: 3 },
        { plan: 'legacy', count: 1 },
      ]),
    ).toEqual({ free: 0, pro: 0, agency: 0, agency50: 0 });
  });
});

describe('API allowances', () => {
  it('API allowances: free 100, pro 2000, agency 10000, agency50 25000', () => {
    expect(getPlanLimits('free').apiCallsPerMonth).toBe(100);
    expect(getPlanLimits('pro').apiCallsPerMonth).toBe(2000);
    expect(getPlanLimits('agency').apiCallsPerMonth).toBe(10000);
    expect(getPlanLimits('agency50').apiCallsPerMonth).toBe(25000);
  });
});

describe('seats', () => {
  // There is no team, organization or invite entity yet, so no plan can
  // honestly carry more than one seat. Raise these when team accounts ship.
  it('every plan has exactly 1 seat until team accounts exist', () => {
    for (const plan of PLAN_NAMES) {
      expect(getPlanLimits(plan).seats).toBe(1);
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
    expect([...PRIORITY_QUEUE_PLANS].sort()).toEqual(['agency', 'agency50', 'internal', 'pro']);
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
      for (const key of ['analytics.aiBots', 'benchmark.competitive'] as const) {
        expect(hasFeature(plan, key)).toBe(false);
      }
    }
  });

  it('every paid plan grants AI visibility tracking, free does not', () => {
    for (const plan of ['pro', 'agency', 'agency50', 'internal'] as const) {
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
  it('PAID_PLAN_NAMES lists the plans a customer can buy, cheapest first', () => {
    expect(PAID_PLAN_NAMES).toEqual(['pro', 'agency', 'agency50']);
  });

  it('isPaidPlan is true only for plans a customer pays for', () => {
    expect(isPaidPlan('pro')).toBe(true);
    expect(isPaidPlan('agency50')).toBe(true);
    expect(isPaidPlan('free')).toBe(false);
    expect(isPaidPlan('internal')).toBe(false);
    expect(isPaidPlan(null)).toBe(false);
    expect(isPaidPlan(undefined)).toBe(false);
    expect(isPaidPlan('business')).toBe(false);
  });

  it('PLAN_RANK orders plans by what they include', () => {
    expect(PLAN_RANK).toEqual({ free: 0, pro: 1, agency: 2, agency50: 3, internal: 4 });
  });

  it('nextPlanUp gives the upgrade path and stops at the biggest plan', () => {
    expect(nextPlanUp('free')).toBe('pro');
    expect(nextPlanUp('pro')).toBe('agency');
    expect(nextPlanUp('agency')).toBe('agency50');
    expect(nextPlanUp('agency50')).toBeNull();
    expect(nextPlanUp('internal')).toBeNull();
    expect(nextPlanUp(null)).toBe('pro');
  });
});

describe('plansWithFeature', () => {
  it('lists the public plans that include white-label, cheapest first', () => {
    expect(plansWithFeature('report.whiteLabel')).toEqual(['agency', 'agency50']);
  });

  it('never lists internal', () => {
    expect(plansWithFeature('report.fixArtifacts')).not.toContain('internal');
  });
});
