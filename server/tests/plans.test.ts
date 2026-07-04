import { describe, it, expect } from 'vitest';
import {
  PLANS,
  getDomainLimits,
  getSiteAnalysisPageCap,
  isUnlimitedPlan,
  getPlanLimits,
  getEntitlements,
  hasFeature,
} from '@shared/plans';

describe('plan domain limits', () => {
  it('free plan allows 0 registered domains', () => {
    const limits = getDomainLimits('free');
    expect(limits.registeredDomains).toBe(0);
    expect(limits.siteAnalysesPerMonth).toBe(0);
    expect(limits.oneOffScansPerMonth).toBe(null);
  });

  it('starter plan allows 1 domain and 1 site analysis per month', () => {
    expect(getDomainLimits('starter').registeredDomains).toBe(1);
    expect(getDomainLimits('starter').siteAnalysesPerMonth).toBe(1);
    expect(getDomainLimits('starter').oneOffScansPerMonth).toBe(100);
  });

  it('pro plan allows 3 domains and 2 site analyses per month', () => {
    expect(getDomainLimits('pro').registeredDomains).toBe(3);
    expect(getDomainLimits('pro').siteAnalysesPerMonth).toBe(2);
    expect(getDomainLimits('pro').oneOffScansPerMonth).toBe(500);
  });

  it('business plan allows 10 domains and weekly site analyses', () => {
    expect(getDomainLimits('business').registeredDomains).toBe(10);
    expect(getDomainLimits('business').siteAnalysesPerMonth).toBe('weekly');
    expect(getDomainLimits('business').oneOffScansPerMonth).toBe(3000);
  });

  it('internal plan is unlimited', () => {
    expect(getDomainLimits('internal').registeredDomains).toBe(null);
    expect(getDomainLimits('internal').siteAnalysesPerMonth).toBe(null);
    expect(getDomainLimits('internal').oneOffScansPerMonth).toBe(null);
  });

  it('unknown plan falls back to free', () => {
    expect(getDomainLimits('bogus').registeredDomains).toBe(0);
  });
});

describe('getSiteAnalysisPageCap', () => {
  it('returns 10 for free plan', () => {
    expect(getSiteAnalysisPageCap('free')).toBe(10);
  });
  it('returns 50 for starter plan', () => {
    expect(getSiteAnalysisPageCap('starter')).toBe(50);
  });
  it('returns 200 for pro plan', () => {
    expect(getSiteAnalysisPageCap('pro')).toBe(200);
  });
  it('returns 1000 for business plan', () => {
    expect(getSiteAnalysisPageCap('business')).toBe(1000);
  });
  it('returns 5000 for internal plan', () => {
    expect(getSiteAnalysisPageCap('internal')).toBe(5000);
  });
  it('falls back to free cap on unknown plan', () => {
    expect(getSiteAnalysisPageCap('bogus')).toBe(10);
  });
});

describe('isUnlimitedPlan', () => {
  it('returns true for internal plan', () => {
    expect(isUnlimitedPlan('internal')).toBe(true);
  });
  it('returns false for business plan', () => {
    expect(isUnlimitedPlan('business')).toBe(false);
  });
  it('returns false for free plan', () => {
    expect(isUnlimitedPlan('free')).toBe(false);
  });
});

describe('plan scheduledScans limits', () => {
  it('free plan has 0 scheduled scan slots', () => {
    expect(getPlanLimits('free').scheduledScans).toBe(0);
  });

  it('starter plan has 3 scheduled scan slots', () => {
    expect(getPlanLimits('starter').scheduledScans).toBe(3);
  });

  it('pro plan has 10 scheduled scan slots', () => {
    expect(getPlanLimits('pro').scheduledScans).toBe(10);
  });

  it('business plan has 30 scheduled scan slots', () => {
    expect(getPlanLimits('business').scheduledScans).toBe(30);
  });

  it('internal plan has unlimited scheduled scan slots', () => {
    expect(getPlanLimits('internal').scheduledScans).toBe(null);
  });

  it('unknown plan falls back to 0 slots', () => {
    expect(getPlanLimits('bogus').scheduledScans).toBe(0);
  });
});

describe('API allowances', () => {
  it('API allowances follow the pivot: free 25, pro 500, agency 3000', () => {
    expect(getPlanLimits('free').apiCreditsPerMonth).toBe(25);
    expect(getPlanLimits('pro').apiCreditsPerMonth).toBe(500);
    expect(getPlanLimits('agency').apiCreditsPerMonth).toBe(3000);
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
