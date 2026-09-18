import { describe, it, expect } from 'vitest';
import {
  PLANS,
  PUBLIC_PLAN_NAMES,
  getDomainLimits,
  getSiteAnalysisPageCap,
  getPlanLimits,
  getEntitlements,
  hasFeature,
} from '@shared/plans';

describe('plan structure after pivot', () => {
  it('exactly free, pro, agency are public', () => {
    expect([...PUBLIC_PLAN_NAMES].sort()).toEqual(['agency', 'free', 'pro']);
  });

  it('free: 0 domains, 30 scans/day guardrail, 3 grants, 30-day history, 25 API calls', () => {
    const l = getPlanLimits('free');
    expect(l.monitoredDomains).toBe(0);
    expect(l.scansPerDayPerUser).toBe(30);
    expect(l.fullReportGrantsPerMonth).toBe(3);
    expect(l.historyDays).toBe(30);
    expect(l.apiCallsPerMonth).toBe(25);
    expect(l.siteAnalysisPageCap).toBe(10);
  });

  it('pro: 3 domains, weekly site analyses, 10 scheduled scans, 500 API, no guardrail', () => {
    const l = getPlanLimits('pro');
    expect(l.monitoredDomains).toBe(3);
    expect(l.siteAnalysesPerMonth).toBe('weekly');
    expect(l.scheduledScans).toBe(10);
    expect(l.apiCallsPerMonth).toBe(500);
    expect(l.scansPerDayPerUser).toBeNull();
    expect(l.historyDays).toBeNull();
    expect(l.siteAnalysisPageCap).toBe(1000);
    expect(l.fullReportGrantsPerMonth).toBe(0);
  });

  it('agency: 10 domains, 5 seats, 30 scheduled scans, 3000 API', () => {
    const l = getPlanLimits('agency');
    expect(l.monitoredDomains).toBe(10);
    expect(l.seats).toBe(5);
    expect(l.scheduledScans).toBe(30);
    expect(l.apiCallsPerMonth).toBe(3000);
    expect(l.siteAnalysisPageCap).toBe(5000);
    expect(l.historyDays).toBeNull();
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
    expect(getPlanLimits('starter').monitoredDomains).toBe(0); // starter no longer exists
    expect(getPlanLimits('business').monitoredDomains).toBe(0); // business no longer exists
  });
});

describe('plan domain limits', () => {
  it('free plan allows 0 monitored domains and no site analyses', () => {
    const limits = getDomainLimits('free');
    expect(limits.monitoredDomains).toBe(0);
    expect(limits.siteAnalysesPerMonth).toBe(0);
  });

  it('pro plan allows 3 domains and weekly site analyses', () => {
    expect(getDomainLimits('pro').monitoredDomains).toBe(3);
    expect(getDomainLimits('pro').siteAnalysesPerMonth).toBe('weekly');
  });

  it('agency plan allows 10 domains and weekly site analyses', () => {
    expect(getDomainLimits('agency').monitoredDomains).toBe(10);
    expect(getDomainLimits('agency').siteAnalysesPerMonth).toBe('weekly');
  });

  it('internal plan is unlimited', () => {
    expect(getDomainLimits('internal').monitoredDomains).toBe(null);
    expect(getDomainLimits('internal').siteAnalysesPerMonth).toBe(null);
  });

  it('unknown plan falls back to free', () => {
    expect(getDomainLimits('bogus').monitoredDomains).toBe(0);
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
  it('pro plan has 10 scheduled scan slots', () => {
    expect(getPlanLimits('pro').scheduledScans).toBe(10);
  });
  it('agency plan has 30 scheduled scan slots', () => {
    expect(getPlanLimits('agency').scheduledScans).toBe(30);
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

describe('full report grants', () => {
  it('free grants 3 first-full-report unlocks/month; paid plans hold the entitlement outright', () => {
    expect(getPlanLimits('free').fullReportGrantsPerMonth).toBe(3);
    expect(getPlanLimits('pro').fullReportGrantsPerMonth).toBe(0);
    expect(getPlanLimits('agency').fullReportGrantsPerMonth).toBe(0);
    expect(getPlanLimits('internal').fullReportGrantsPerMonth).toBe(0);
  });
});

describe('API allowances', () => {
  it('API allowances follow the pivot: free 25, pro 500, agency 3000', () => {
    expect(getPlanLimits('free').apiCallsPerMonth).toBe(25);
    expect(getPlanLimits('pro').apiCallsPerMonth).toBe(500);
    expect(getPlanLimits('agency').apiCallsPerMonth).toBe(3000);
  });
});

describe('seats (config-only in Phase 1)', () => {
  it('free/pro get 1 seat, agency gets 5', () => {
    expect(getPlanLimits('free').seats).toBe(1);
    expect(getPlanLimits('pro').seats).toBe(1);
    expect(getPlanLimits('agency').seats).toBe(5);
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
    expect(hasFeature('agency', 'benchmark.competitive')).toBe(true);
  });

  it('internal plan has every feature', () => {
    expect(hasFeature('internal', 'report.recommendations')).toBe(true);
    expect(hasFeature('internal', 'benchmark.competitive')).toBe(true);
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
