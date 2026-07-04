/**
 * Plan configuration - single source of truth for all plan limits.
 *
 * To add/change a plan, just edit this file. Everything else
 * (usage checks, pricing page, API limits) reads from here.
 */

/**
 * Feature entitlements. Sections of the product map to these keys via
 * shared/reportSections.ts - moving the paywall line is a config edit here
 * or there, never a code change.
 */
export type FeatureKey =
  | 'report.recommendations' // suggestions, action items, fix checklist, "why" detail
  | 'report.fixArtifacts' // generated llms.txt / robots.txt / JSON-LD (Phase 2+)
  | 'report.pdfExport'
  | 'report.whiteLabel'
  | 'monitoring.recurring' // scheduled scans + weekly site analyses
  | 'monitoring.trends' // Phase 3
  | 'monitoring.alerts' // Phase 3
  | 'monitoring.fixVerification' // Phase 3
  | 'analytics.aiBots' // Phase 4
  | 'tracking.citations' // Phase 4
  | 'benchmark.competitive' // Phase 5
  | 'api.fullResponse';

const PRO_FEATURES: readonly FeatureKey[] = [
  'report.recommendations',
  'report.fixArtifacts',
  'report.pdfExport',
  'monitoring.recurring',
  'monitoring.trends',
  'monitoring.alerts',
  'monitoring.fixVerification',
  'api.fullResponse',
];

const AGENCY_FEATURES: readonly FeatureKey[] = [
  ...PRO_FEATURES,
  'report.whiteLabel',
  'analytics.aiBots',
  'tracking.citations',
  'benchmark.competitive',
];

export interface PlanLimits {
  /** Monthly report limit (web UI). null = unlimited / not enforced */
  reportsPerMonth: number | null;
  /** Daily report limit (web UI). null = not daily-throttled */
  reportsPerDay: number | null;
  /** Monthly API credit limit (API v1 /analyze calls). null = unlimited */
  apiCreditsPerMonth: number | null;
  /** Number of registered domains allowed. 0 = none, null = unlimited */
  registeredDomains: number | null;
  /** Site analyses per month. 0 = none, 'weekly' = ~4/month, null = unlimited */
  siteAnalysesPerMonth: number | 'weekly' | null;
  /** One-off (non-domain) scans per month. null = unlimited */
  oneOffScansPerMonth: number | null;
  /** Hard per-run page cap for a site analysis crawl */
  siteAnalysisPageCap: number;
  /** Number of scheduled (recurring) page scan slots. 0 = none, null = unlimited */
  scheduledScans: number | null;
  /** Monthly first-full-report unlock grants per domain. Paid plans hold the entitlement outright, so this is 0 for them. */
  fullReportGrantsPerMonth: number;
  /** Abuse guardrail: max scans/day for a signed-in user. null = no daily guardrail (paid/internal). */
  scansPerDayPerUser: number | null;
}

/** Abuse guardrail: max scans/day/IP for unauthenticated (anonymous) users. */
export const ANON_SCANS_PER_DAY_PER_IP = 5;

export interface PlanConfig extends PlanLimits {
  label: string;
  /** Short description of the plan */
  description: string;
  /** Monthly price in USD. 0 = free, null = not publicly sold */
  monthlyPrice: number | null;
  /** Feature entitlements for this plan */
  features: readonly FeatureKey[];
  /** Display strings for the pricing page */
  display: {
    reports: string;
    apiCredits: string;
    overageReport: string;
    overageApi: string;
    support: string;
    history: string;
  };
}

export const PLANS = {
  free: {
    label: 'Free',
    description: 'To try it out.',
    reportsPerMonth: null,
    reportsPerDay: 1,
    apiCreditsPerMonth: 25,
    registeredDomains: 0,
    siteAnalysesPerMonth: 0,
    oneOffScansPerMonth: null,
    siteAnalysisPageCap: 10,
    scheduledScans: 0,
    fullReportGrantsPerMonth: 3,
    scansPerDayPerUser: 30,
    monthlyPrice: 0,
    features: [],
    display: {
      reports: '1 per day + 5 welcome',
      apiCredits: '25',
      overageReport: '-',
      overageApi: '-',
      support: 'Community',
      history: '30 days',
    },
  },
  starter: {
    label: 'Starter',
    description: 'For solo site owners.',
    reportsPerMonth: 100,
    reportsPerDay: null,
    apiCreditsPerMonth: 0,
    registeredDomains: 1,
    siteAnalysesPerMonth: 1,
    oneOffScansPerMonth: 100,
    siteAnalysisPageCap: 50,
    scheduledScans: 3,
    fullReportGrantsPerMonth: 0,
    scansPerDayPerUser: 30,
    monthlyPrice: 9,
    features: [],
    display: {
      reports: '100',
      apiCredits: '',
      overageReport: '-',
      overageApi: '-',
      support: 'Email',
      history: '90 days',
    },
  },
  pro: {
    label: 'Pro',
    description: 'For developers and freelancers.',
    reportsPerMonth: 500,
    reportsPerDay: null,
    apiCreditsPerMonth: 500,
    registeredDomains: 3,
    siteAnalysesPerMonth: 2,
    oneOffScansPerMonth: 500,
    siteAnalysisPageCap: 200,
    scheduledScans: 10,
    fullReportGrantsPerMonth: 0,
    scansPerDayPerUser: null,
    monthlyPrice: 29,
    features: PRO_FEATURES,
    display: {
      reports: '500',
      apiCredits: '500',
      overageReport: '-',
      overageApi: '-',
      support: 'Priority email',
      history: '1 year',
    },
  },
  business: {
    label: 'Business',
    description: 'For agencies and SEO teams.',
    reportsPerMonth: 3000,
    reportsPerDay: null,
    apiCreditsPerMonth: 3000,
    registeredDomains: 10,
    siteAnalysesPerMonth: 'weekly',
    oneOffScansPerMonth: 3000,
    siteAnalysisPageCap: 1000,
    scheduledScans: 30,
    fullReportGrantsPerMonth: 0,
    scansPerDayPerUser: null,
    monthlyPrice: 99,
    features: PRO_FEATURES,
    display: {
      reports: '3,000',
      apiCredits: '3,000',
      overageReport: '-',
      overageApi: '-',
      support: 'Priority email',
      history: 'Unlimited',
    },
  },
  agency: {
    label: 'Agency',
    description: 'For agencies and SEO teams.',
    reportsPerMonth: null,
    reportsPerDay: null,
    apiCreditsPerMonth: 3000,
    registeredDomains: 10,
    siteAnalysesPerMonth: 'weekly',
    oneOffScansPerMonth: null,
    siteAnalysisPageCap: 1000,
    scheduledScans: 30,
    fullReportGrantsPerMonth: 0,
    scansPerDayPerUser: null,
    monthlyPrice: 99,
    features: AGENCY_FEATURES,
    display: {
      reports: 'Unlimited',
      apiCredits: '3,000',
      overageReport: '-',
      overageApi: '-',
      support: 'Priority email',
      history: 'Unlimited',
    },
  },
  internal: {
    label: 'Internal',
    description: 'Internal use only.',
    reportsPerMonth: null,
    reportsPerDay: null,
    apiCreditsPerMonth: null,
    registeredDomains: null,
    siteAnalysesPerMonth: null,
    oneOffScansPerMonth: null,
    siteAnalysisPageCap: 5000,
    scheduledScans: null,
    fullReportGrantsPerMonth: 0,
    scansPerDayPerUser: null,
    monthlyPrice: null,
    features: AGENCY_FEATURES,
    display: {
      reports: 'Unlimited',
      apiCredits: 'Unlimited',
      overageReport: 'N/A',
      overageApi: 'N/A',
      support: 'Direct',
      history: 'Unlimited',
    },
  },
} as const satisfies Record<string, PlanConfig>;

export type PlanName = keyof typeof PLANS;

/** All valid plan names */
export const PLAN_NAMES = Object.keys(PLANS) as PlanName[];

/** Public plans (shown on pricing page) */
export const PUBLIC_PLAN_NAMES = PLAN_NAMES.filter((n) => n !== 'internal') as Exclude<
  PlanName,
  'internal'
>[];

export function getPlanLimits(plan: string | undefined | null): PlanLimits {
  const key = (plan ?? 'free') as PlanName;
  const config = PLANS[key];
  if (!config) {
    // Unknown plan → fall back to free
    return {
      reportsPerMonth: PLANS.free.reportsPerMonth,
      reportsPerDay: PLANS.free.reportsPerDay,
      apiCreditsPerMonth: PLANS.free.apiCreditsPerMonth,
      registeredDomains: PLANS.free.registeredDomains,
      siteAnalysesPerMonth: PLANS.free.siteAnalysesPerMonth,
      oneOffScansPerMonth: PLANS.free.oneOffScansPerMonth,
      siteAnalysisPageCap: PLANS.free.siteAnalysisPageCap,
      scheduledScans: PLANS.free.scheduledScans,
      fullReportGrantsPerMonth: PLANS.free.fullReportGrantsPerMonth,
      scansPerDayPerUser: PLANS.free.scansPerDayPerUser,
    };
  }
  return {
    reportsPerMonth: config.reportsPerMonth,
    reportsPerDay: config.reportsPerDay,
    apiCreditsPerMonth: config.apiCreditsPerMonth,
    registeredDomains: config.registeredDomains,
    siteAnalysesPerMonth: config.siteAnalysesPerMonth,
    oneOffScansPerMonth: config.oneOffScansPerMonth,
    siteAnalysisPageCap: config.siteAnalysisPageCap,
    scheduledScans: config.scheduledScans,
    fullReportGrantsPerMonth: config.fullReportGrantsPerMonth,
    scansPerDayPerUser: config.scansPerDayPerUser,
  };
}

export function isUnlimitedPlan(plan: string | undefined | null): boolean {
  const limits = getPlanLimits(plan);
  return (
    limits.reportsPerMonth === null &&
    limits.reportsPerDay === null &&
    limits.apiCreditsPerMonth === null &&
    limits.registeredDomains === null &&
    limits.siteAnalysesPerMonth === null &&
    limits.oneOffScansPerMonth === null
  );
}

export type DomainLimits = Pick<
  PlanLimits,
  'registeredDomains' | 'siteAnalysesPerMonth' | 'oneOffScansPerMonth'
>;

/** Hard per-run page cap for a site analysis, by plan. */
export function getSiteAnalysisPageCap(plan: string | undefined | null): number {
  const key = (plan ?? 'free') as PlanName;
  const config = PLANS[key];
  return config ? config.siteAnalysisPageCap : PLANS.free.siteAnalysisPageCap;
}

export function getDomainLimits(plan: string | undefined | null): DomainLimits {
  const limits = getPlanLimits(plan);
  return {
    registeredDomains: limits.registeredDomains,
    siteAnalysesPerMonth: limits.siteAnalysesPerMonth,
    oneOffScansPerMonth: limits.oneOffScansPerMonth,
  };
}

const EMPTY_FEATURES: ReadonlySet<FeatureKey> = new Set();

export function getEntitlements(plan: string | undefined | null): ReadonlySet<FeatureKey> {
  const config = PLANS[(plan ?? 'free') as PlanName];
  if (!config) return EMPTY_FEATURES;
  return new Set(config.features);
}

export function hasFeature(plan: string | undefined | null, key: FeatureKey): boolean {
  return getEntitlements(plan).has(key);
}
