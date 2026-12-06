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
  | 'report.recommendations' // suggestions, action items, "why" detail
  | 'report.fixChecklist' // the fix checklist; free accounts get it through monthly unlock grants
  | 'report.fixArtifacts' // ready-to-commit robots.txt / llms.txt / JSON-LD; Pro and up, never granted
  | 'report.pdfExport'
  | 'report.whiteLabel'
  | 'monitoring.recurring' // scheduled scans + weekly site analyses
  | 'queue.priority' // in each turn of the queue, a scan starts before free and anonymous scans
  | 'monitoring.trends' // Phase 3
  | 'monitoring.alerts' // Phase 3
  | 'monitoring.fixVerification' // Phase 3
  // Reserved for features that are not built. No plan may grant these until
  // they ship (server/tests/plans.test.ts enforces it), or entitlement checks
  // and anything derived from them would promise what the product cannot do.
  | 'analytics.aiBots' // Phase 4
  | 'tracking.citations' // Phase 4
  | 'benchmark.competitive' // Phase 5
  | 'api.fullResponse';

const PRO_FEATURES: readonly FeatureKey[] = [
  'report.recommendations',
  'report.fixChecklist',
  'report.fixArtifacts',
  'report.pdfExport',
  'monitoring.recurring',
  'monitoring.trends',
  'monitoring.alerts',
  'monitoring.fixVerification',
  'api.fullResponse',
  'queue.priority',
];

const AGENCY_FEATURES: readonly FeatureKey[] = [...PRO_FEATURES, 'report.whiteLabel'];

export interface PlanLimits {
  /** Number of monitored (verified) domains allowed. 0 = none, null = unlimited */
  monitoredDomains: number | null;
  /**
   * Seats included with the plan. Every plan is 1 because there is no team,
   * organization or invite entity yet; raise it only when team accounts ship.
   */
  seats: number;
  /** Monthly API call allowance (API v1 /analyze calls). null = unlimited */
  apiCallsPerMonth: number | null;
  /** Number of scheduled (recurring) page scan slots. 0 = none, null = unlimited */
  scheduledScans: number | null;
  /** Site analyses per month. 0 = none, 'weekly' = ~4/month, null = unlimited */
  siteAnalysesPerMonth: 0 | 'weekly' | null;
  /** Hard per-run page cap for a site analysis crawl */
  siteAnalysisPageCap: number;
  /** Report history retention in days. null = unrestricted. */
  historyDays: number | null;
  /** Abuse guardrail: max scans/day for a signed-in user. null = no daily guardrail (paid/internal). */
  scansPerDayPerUser: number | null;
  /** Monthly first-full-report unlock grants per domain. Paid plans hold the entitlement outright, so this is 0 for them. */
  fullReportGrantsPerMonth: number;
}

/**
 * Re-scans: re-checking the pages behind an issue after a fix. They are
 * separate from the weekly site analysis on paid plans, with their own cap.
 */
export const RESCANS_PER_SITE_PER_DAY = 10;
export const RESCAN_PAGE_CAP = 25;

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
    description: 'For anyone checking whether AI can read their site.',
    monitoredDomains: 1,
    seats: 1,
    apiCallsPerMonth: 100,
    scheduledScans: 0,
    siteAnalysesPerMonth: 0,
    siteAnalysisPageCap: 10,
    historyDays: 30,
    scansPerDayPerUser: 30,
    fullReportGrantsPerMonth: 3,
    monthlyPrice: 0,
    features: [],
    display: {
      reports: 'Unlimited',
      apiCredits: '100 / mo',
      overageReport: '-',
      overageApi: '-',
      support: 'Community',
      history: '30 days',
    },
  },
  pro: {
    label: 'Pro',
    description: 'For up to 3 sites, your own or client sites.',
    monitoredDomains: 3,
    seats: 1,
    apiCallsPerMonth: 2000,
    scheduledScans: 15,
    siteAnalysesPerMonth: 'weekly',
    siteAnalysisPageCap: 1000,
    historyDays: null,
    scansPerDayPerUser: null,
    fullReportGrantsPerMonth: 0,
    monthlyPrice: 29,
    features: PRO_FEATURES,
    display: {
      reports: 'Unlimited',
      apiCredits: '2,000 / mo',
      overageReport: '-',
      overageApi: '-',
      support: 'Priority email',
      history: 'Unlimited',
    },
  },
  agency: {
    label: 'Studio',
    description: 'For agencies with up to 20 client sites.',
    monitoredDomains: 20,
    seats: 1,
    apiCallsPerMonth: 10000,
    scheduledScans: 100,
    siteAnalysesPerMonth: 'weekly',
    siteAnalysisPageCap: 5000,
    historyDays: null,
    scansPerDayPerUser: null,
    fullReportGrantsPerMonth: 0,
    monthlyPrice: 149,
    features: AGENCY_FEATURES,
    display: {
      reports: 'Unlimited',
      apiCredits: '10,000 / mo',
      overageReport: '-',
      overageApi: '-',
      support: 'Priority email',
      history: 'Unlimited',
    },
  },
  agency50: {
    label: 'Agency',
    description: 'For agencies with up to 50 client sites.',
    monitoredDomains: 50,
    seats: 1,
    apiCallsPerMonth: 25000,
    scheduledScans: 250,
    siteAnalysesPerMonth: 'weekly',
    siteAnalysisPageCap: 5000,
    historyDays: null,
    scansPerDayPerUser: null,
    fullReportGrantsPerMonth: 0,
    monthlyPrice: 299,
    features: AGENCY_FEATURES,
    display: {
      reports: 'Unlimited',
      apiCredits: '25,000 / mo',
      overageReport: '-',
      overageApi: '-',
      support: 'Priority email',
      history: 'Unlimited',
    },
  },
  internal: {
    label: 'Internal',
    description: 'Internal use only.',
    monitoredDomains: null,
    seats: 1,
    apiCallsPerMonth: null,
    scheduledScans: null,
    siteAnalysesPerMonth: null,
    siteAnalysisPageCap: 5000,
    historyDays: null,
    scansPerDayPerUser: null,
    fullReportGrantsPerMonth: 0,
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

/** The largest page cap of any plan: the most pages a caller may ask a site run for. */
export const MAX_SITE_ANALYSIS_PAGES = Math.max(
  ...PLAN_NAMES.map((n) => PLANS[n].siteAnalysisPageCap),
);

/** Public plans (shown on pricing page) */
export type PublicPlanName = Exclude<PlanName, 'internal'>;
export const PUBLIC_PLAN_NAMES = PLAN_NAMES.filter((n) => n !== 'internal') as PublicPlanName[];

/**
 * History-retention cutoff for a plan. Free retains 30 days; paid/internal
 * plans have `historyDays === null` and get no cutoff (full history).
 * Anonymous users resolve to the 'free' plan, so they inherit the 30-day window.
 */
export function historyRetentionCutoff(plan: string): Date | undefined {
  const historyDays = getPlanLimits(plan).historyDays;
  return historyDays !== null ? new Date(Date.now() - historyDays * 86400000) : undefined;
}

export function getPlanLimits(plan: string | undefined | null): PlanLimits {
  const key = (plan ?? 'free') as PlanName;
  const config = PLANS[key];
  const source = config ?? PLANS.free;
  return {
    monitoredDomains: source.monitoredDomains,
    seats: source.seats,
    apiCallsPerMonth: source.apiCallsPerMonth,
    scheduledScans: source.scheduledScans,
    siteAnalysesPerMonth: source.siteAnalysesPerMonth,
    siteAnalysisPageCap: source.siteAnalysisPageCap,
    historyDays: source.historyDays,
    scansPerDayPerUser: source.scansPerDayPerUser,
    fullReportGrantsPerMonth: source.fullReportGrantsPerMonth,
  };
}

/** Canonical display label for a plan (e.g. dashboard plan badges). Single source of truth. */
export function getPlanLabel(plan: string | undefined | null): string {
  const key = (plan ?? 'free') as PlanName;
  const config = PLANS[key];
  return (config ?? PLANS.free).label;
}

export type DomainLimits = Pick<PlanLimits, 'monitoredDomains' | 'siteAnalysesPerMonth'>;

/** Hard per-run page cap for a site analysis, by plan. */
export function getSiteAnalysisPageCap(plan: string | undefined | null): number {
  const key = (plan ?? 'free') as PlanName;
  const config = PLANS[key];
  return config ? config.siteAnalysisPageCap : PLANS.free.siteAnalysisPageCap;
}

export function getDomainLimits(plan: string | undefined | null): DomainLimits {
  const limits = getPlanLimits(plan);
  return {
    monitoredDomains: limits.monitoredDomains,
    siteAnalysesPerMonth: limits.siteAnalysesPerMonth,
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

/** Public plans that include a feature, cheapest first. For upsell copy. */
export function plansWithFeature(key: FeatureKey): PublicPlanName[] {
  return PUBLIC_PLAN_NAMES.filter((n) => hasFeature(n, key));
}

/** Plans a customer pays for, cheapest first. Checkout accepts only these. */
export const PAID_PLAN_NAMES = PUBLIC_PLAN_NAMES.filter(
  (n) => (PLANS[n].monthlyPrice ?? 0) > 0,
) as readonly Exclude<PlanName, 'free' | 'internal'>[];

export function isPaidPlan(plan: string | null | undefined): boolean {
  return (PAID_PLAN_NAMES as readonly string[]).includes(plan ?? '');
}

/**
 * Users per public plan, for the admin chart. Every public plan gets a key,
 * also with 0 users. internal and unknown keys are left out.
 */
export function countUsersByPlan(
  rows: readonly { plan: string; count: number }[],
): Record<PublicPlanName, number> {
  const counts = Object.fromEntries(PUBLIC_PLAN_NAMES.map((n) => [n, 0])) as Record<
    PublicPlanName,
    number
  >;
  for (const row of rows) {
    if (row.plan in counts) counts[row.plan as PublicPlanName] = row.count;
  }
  return counts;
}

/** What each plan includes, lowest first. When two plans apply, the higher rank wins. */
export const PLAN_RANK: Record<PlanName, number> = {
  free: 0,
  pro: 1,
  agency: 2,
  agency50: 3,
  internal: 4,
};

/** The plan to offer when a limit is reached. null = the biggest plan; above it, contact us. */
export function nextPlanUp(plan: string | null | undefined): PlanName | null {
  const ladder: readonly PlanName[] = ['free', ...PAID_PLAN_NAMES];
  const index = ladder.indexOf((plan ?? 'free') as PlanName);
  return index === -1 ? null : (ladder[index + 1] ?? null);
}

/** Plans whose queued scans start first in each turn. Read by the scan worker's queue order. */
export const PRIORITY_QUEUE_PLANS: readonly PlanName[] = PLAN_NAMES.filter((plan) =>
  hasFeature(plan, 'queue.priority'),
);
