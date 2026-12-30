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
  | 'report.fixChecklist' // the fix checklist; the web report, the API and MCP have it for everyone
  | 'report.fixArtifacts' // ready-to-commit robots.txt / llms.txt / JSON-LD; Pro and up, never granted
  | 'report.pdfExport'
  | 'report.whiteLabel'
  | 'monitoring.recurring' // scheduled scans + weekly site analyses
  | 'queue.priority' // in each turn of the queue, a scan starts before free and anonymous scans
  | 'searchConsole.history' // daily Search Console totals are stored per domain for the chart and before/after
  | 'monitoring.trends' // Phase 3
  | 'monitoring.alerts' // gates the regression email (Phase 1c)
  | 'monitoring.fixVerification' // Phase 3
  | 'api.fullResponse'
  | 'tracking.citations' // Phase 3a: AI visibility tracking
  | 'analytics.aiBots' // Phase 4: AI bot visits from Cloudflare
  // Reserved for features that are not built. No plan may grant these until
  // they ship (server/tests/plans.test.ts enforces it), or entitlement checks
  // and anything derived from them would promise what the product cannot do.
  | 'benchmark.competitive'; // Phase 5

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
  'searchConsole.history',
  'tracking.citations',
  'analytics.aiBots',
];

const AGENCY_FEATURES: readonly FeatureKey[] = [...PRO_FEATURES, 'report.whiteLabel'];

export interface PlanLimits {
  /** Number of monitored (verified) domains allowed. 0 = none, null = unlimited */
  monitoredDomains: number | null;
  /**
   * Seats included with the plan. A seat is the owner, an active team member
   * or an open member invite (phase 3e). Client users never use a seat.
   * Agency sizes: 3, 5 and 10. Every other plan is 1.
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
}

/**
 * Re-scans: re-checking the pages behind an issue after a fix. They are
 * separate from the weekly site analysis on paid plans, with their own cap.
 */
export const RESCANS_PER_SITE_PER_DAY = 10;
export const RESCAN_PAGE_CAP = 25;

/**
 * PDF exports in one hour for each signed-in person, all PDF routes together
 * (server/middleware/pdfRateLimit.ts). The pricing table shows it.
 */
export const PDF_EXPORTS_PER_HOUR = 10;

/** Abuse guardrail: max scans/day/IP for unauthenticated (anonymous) users. */
export const ANON_SCANS_PER_DAY_PER_IP = 3;

/** What a customer pays for: month by month or a year at once. */
export type BillingInterval = 'month' | 'year';

/** A plan family groups the sizes of one product. The size is `monitoredDomains`. */
export type PlanFamily = 'free' | 'pro' | 'agency' | 'internal' | 'selfhost';

/** Days of the free trial on a paid plan. */
export const TRIAL_DAYS = 7;

/** An Agency trial counts at most this many sites, whatever the size. */
export const AGENCY_TRIAL_SITE_CAP = 10;

export interface PlanConfig extends PlanLimits {
  /** Family name, such as Pro or Agency. The size comes from `monitoredDomains`. */
  label: string;
  family: PlanFamily;
  /** Short description of the plan */
  description: string;
  /** Monthly price in USD. 0 = free, null = not publicly sold */
  monthlyPrice: number | null;
  /** Annual price in USD (ten months). null = no annual price */
  annualPrice: number | null;
  /** true = a customer can pick the plan on the pricing page. Legacy keys, internal and selfhost are false. */
  sold: boolean;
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

const FAMILY_TEXT = {
  pro: { label: 'Pro', description: 'For your own sites or a few client sites.' },
  agency: { label: 'Agency', description: 'For agencies that track client sites.' },
} as const;

/** The label that every plan of a paid family shares, such as "Agency". For copy about the whole family. */
export function planFamilyLabel(family: keyof typeof FAMILY_TEXT): string {
  return FAMILY_TEXT[family].label;
}

const SCHEDULED_SCANS_PER_SITE = 5;
const PRO_API_CALLS = 2000;
const PRO_PAGE_CAP = 1000;
const AGENCY_PAGE_CAP = 5000;

/** The fields every plan of a family shares, apart from the size and the price. */
function familyPlan(
  family: 'pro' | 'agency',
  sites: number,
  apiCallsPerMonth: number,
  apiCredits: string,
  seats = 1,
) {
  return {
    label: FAMILY_TEXT[family].label,
    family,
    description: FAMILY_TEXT[family].description,
    monitoredDomains: sites,
    seats,
    apiCallsPerMonth,
    scheduledScans: sites * SCHEDULED_SCANS_PER_SITE,
    siteAnalysesPerMonth: 'weekly' as const,
    siteAnalysisPageCap: family === 'pro' ? PRO_PAGE_CAP : AGENCY_PAGE_CAP,
    historyDays: null,
    scansPerDayPerUser: null,
    features: family === 'pro' ? PRO_FEATURES : AGENCY_FEATURES,
    display: {
      reports: 'Unlimited',
      apiCredits,
      overageReport: '-',
      overageApi: '-',
      support: family === 'agency' ? 'Priority email' : 'Email',
      history: 'Unlimited',
    },
  };
}

/** A plan on sale: the annual price is ten months of the monthly price. */
function soldPlan(
  family: 'pro' | 'agency',
  sites: number,
  monthlyPrice: number,
  apiCallsPerMonth: number,
  apiCredits: string,
  seats = 1,
) {
  return {
    ...familyPlan(family, sites, apiCallsPerMonth, apiCredits, seats),
    monthlyPrice,
    annualPrice: monthlyPrice * 10,
    sold: true,
  };
}

export const PLANS = {
  free: {
    label: 'Free',
    family: 'free',
    description: 'For anyone checking whether AI can read their site.',
    monitoredDomains: 1,
    seats: 1,
    apiCallsPerMonth: 100,
    scheduledScans: 0,
    siteAnalysesPerMonth: 0,
    siteAnalysisPageCap: 10,
    historyDays: 30,
    scansPerDayPerUser: 30,
    monthlyPrice: 0,
    annualPrice: null,
    sold: true,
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
  pro1: soldPlan('pro', 1, 29, PRO_API_CALLS, '2,000 / mo'),
  pro3: soldPlan('pro', 3, 49, PRO_API_CALLS, '2,000 / mo'),
  pro5: soldPlan('pro', 5, 79, PRO_API_CALLS, '2,000 / mo'),
  agency10: soldPlan('agency', 10, 199, 10000, '10,000 / mo', 3),
  agency25: soldPlan('agency', 25, 449, 25000, '25,000 / mo', 5),
  agency50: soldPlan('agency', 50, 799, 50000, '50,000 / mo', 10),
  /** Legacy key: 3 sites at $29. Team accounts still hold it. Not sold. */
  pro: {
    ...familyPlan('pro', 3, PRO_API_CALLS, '2,000 / mo'),
    monthlyPrice: 29,
    annualPrice: null,
    sold: false,
  },
  /** Legacy key: the old Studio plan, 20 sites at $149. Team accounts still hold it. Not sold. */
  agency: {
    ...familyPlan('agency', 20, 10000, '10,000 / mo', 3),
    monthlyPrice: 149,
    annualPrice: null,
    sold: false,
  },
  internal: {
    label: 'Internal',
    family: 'internal',
    description: 'Internal use only.',
    monitoredDomains: null,
    seats: 10,
    apiCallsPerMonth: null,
    scheduledScans: null,
    siteAnalysesPerMonth: null,
    siteAnalysisPageCap: 5000,
    historyDays: null,
    scansPerDayPerUser: null,
    monthlyPrice: null,
    annualPrice: null,
    sold: false,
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
  /**
   * Every user of a self-hosted copy (server/selfHost/plan.ts). Nobody in the
   * cloud has it, and no cloud page, list or API answer may name it.
   */
  selfhost: {
    label: 'Self-hosted',
    family: 'selfhost',
    description: 'All features of this copy, without plan limits.',
    monitoredDomains: null,
    seats: 1,
    apiCallsPerMonth: null,
    scheduledScans: null,
    siteAnalysesPerMonth: null,
    siteAnalysisPageCap: 5000,
    historyDays: null,
    scansPerDayPerUser: null,
    monthlyPrice: null,
    annualPrice: null,
    sold: false,
    features: PRO_FEATURES,
    display: {
      reports: 'Unlimited',
      apiCredits: 'Unlimited',
      overageReport: 'N/A',
      overageApi: 'N/A',
      support: 'Community',
      history: 'Unlimited',
    },
  },
} as const satisfies Record<string, PlanConfig>;

export type PlanName = keyof typeof PLANS;

/** The plans that a customer of the cloud can have, legacy keys included. */
export type CustomerPlanName = Exclude<PlanName, 'internal' | 'selfhost'>;

/** All valid plan names */
export const PLAN_NAMES = Object.keys(PLANS) as PlanName[];

/** The largest page cap of any plan: the most pages a caller may ask a site run for. */
export const MAX_SITE_ANALYSIS_PAGES = Math.max(
  ...PLAN_NAMES.map((n) => PLANS[n].siteAnalysisPageCap),
);

/** The six paid sizes on sale, smallest first. */
export type SoldPaidPlan = 'pro1' | 'pro3' | 'pro5' | 'agency10' | 'agency25' | 'agency50';

/** Public plans (shown on pricing page): free and the sold sizes. Legacy keys, internal and selfhost are left out. */
export type PublicPlanName = 'free' | SoldPaidPlan;
export const PUBLIC_PLAN_NAMES = PLAN_NAMES.filter((n) => PLANS[n].sold) as PublicPlanName[];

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
  };
}

/** Canonical display label for a plan (e.g. dashboard plan badges). Single source of truth. */
export function getPlanLabel(plan: string | undefined | null): string {
  const key = (plan ?? 'free') as PlanName;
  const config = PLANS[key];
  return (config ?? PLANS.free).label;
}

/**
 * Name for copy that must tell sizes apart, such as "Pro 5 sites" or
 * "Agency 25 sites". Free and internal have no size and keep the plain label.
 */
export function planDisplayName(plan: string | null | undefined): string {
  const config = PLANS[(plan ?? 'free') as PlanName] as PlanConfig | undefined;
  if (!config) return PLANS.free.label;
  if (
    config.family === 'free' ||
    config.family === 'internal' ||
    config.monitoredDomains === null
  ) {
    return config.label;
  }
  const sites = config.monitoredDomains;
  return `${config.label} ${sites} ${sites === 1 ? 'site' : 'sites'}`;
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

/** Sold paid plans, ordered by sites. Checkout accepts only these. */
export const SOLD_PAID_PLAN_NAMES = PUBLIC_PLAN_NAMES.filter(
  (n): n is SoldPaidPlan => n !== 'free',
).sort((a, b) => (PLANS[a].monitoredDomains ?? 0) - (PLANS[b].monitoredDomains ?? 0));

/** Same list as SOLD_PAID_PLAN_NAMES: the plans a customer can buy. */
export const PAID_PLAN_NAMES: readonly SoldPaidPlan[] = SOLD_PAID_PLAN_NAMES;

/** true for every key with a price, legacy keys included: a team account on `pro` is not free. */
export function isPaidPlan(plan: string | null | undefined): boolean {
  if (!plan || !Object.prototype.hasOwnProperty.call(PLANS, plan)) return false;
  return (PLANS[plan as PlanName].monthlyPrice ?? 0) > 0;
}

/**
 * Users per plan key, for the admin chart. Every public plan and every legacy
 * paid key gets a count, also 0, so a team account on a legacy key stays
 * visible. internal, selfhost and unknown keys are left out.
 */
export function countUsersByPlan(
  rows: readonly { plan: string; count: number }[],
): Record<CustomerPlanName, number> {
  const keys = PLAN_NAMES.filter((n) => n !== 'internal' && n !== 'selfhost');
  const counts = Object.fromEntries(keys.map((n) => [n, 0])) as Record<CustomerPlanName, number>;
  for (const row of rows) {
    if (row.plan in counts) counts[row.plan as CustomerPlanName] = row.count;
  }
  return counts;
}

/** What each plan includes, lowest first. When two plans apply, the higher rank wins. */
export const PLAN_RANK: Record<PlanName, number> = {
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
  // The features of Pro. No product in Polar has it. The billing code can only meet it in a
  // cloud row with this text, which counts as Free (server/selfHost/plan.ts).
  selfhost: 3,
};

/**
 * The plan to offer when a limit is reached. null = the biggest plan; above it, contact us.
 * A legacy key is off the ladder: it gets the first sold plan with more sites.
 */
export function nextPlanUp(plan: string | null | undefined): PlanName | null {
  const key = plan ?? 'free';
  const ladder: readonly PlanName[] = ['free', ...SOLD_PAID_PLAN_NAMES];
  const index = ladder.indexOf(key as PlanName);
  if (index !== -1) return ladder[index + 1] ?? null;
  if (!Object.prototype.hasOwnProperty.call(PLANS, key)) return null;
  const sites = PLANS[key as PlanName].monitoredDomains;
  if (sites === null) return null;
  return SOLD_PAID_PLAN_NAMES.find((n) => PLANS[n].monitoredDomains > sites) ?? null;
}

/**
 * Sites an account may monitor right now. An Agency trial counts at most
 * AGENCY_TRIAL_SITE_CAP sites, whatever the size. null = unlimited.
 */
export function effectiveSiteLimit(
  plan: string | null | undefined,
  trialEndsAt: Date | null,
  now: Date,
): number | null {
  const sites = getPlanLimits(plan).monitoredDomains;
  const config = PLANS[(plan ?? 'free') as PlanName] as PlanConfig | undefined;
  const inTrial = trialEndsAt !== null && trialEndsAt.getTime() > now.getTime();
  if (sites === null || config?.family !== 'agency' || !inTrial) return sites;
  return Math.min(sites, AGENCY_TRIAL_SITE_CAP);
}

/** "27 December 2026". UTC, so the day does not move with the viewer's zone. */
export function formatPlanDate(value: Date | string): string | null {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return date.toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

/**
 * Why an Agency trial refuses a site the plan would allow, such as
 * "During the trial, Agency tracks up to 10 sites. All 25 open on 27 December 2026."
 */
export function trialCapText(plan: string, trialEndsAt: Date | string | null): string {
  const config = PLANS[plan as PlanName] as PlanConfig | undefined;
  const sites = config?.monitoredDomains ?? AGENCY_TRIAL_SITE_CAP;
  const date = trialEndsAt ? formatPlanDate(trialEndsAt) : null;
  return `During the trial, ${config?.label ?? 'Agency'} tracks up to ${AGENCY_TRIAL_SITE_CAP} sites. All ${sites} open ${date ? `on ${date}` : 'when the trial ends'}.`;
}

/** true when `to` has more sites than `from`, or the same sites and the change is month to year. */
export function isUpgrade(
  from: { plan: PlanName; interval: BillingInterval },
  to: { plan: PlanName; interval: BillingInterval },
): boolean {
  const fromSites = PLANS[from.plan].monitoredDomains ?? Infinity;
  const toSites = PLANS[to.plan].monitoredDomains ?? Infinity;
  if (toSites !== fromSites) return toSites > fromSites;
  return from.interval === 'month' && to.interval === 'year';
}

/** Plans whose queued scans start first in each turn. Read by the scan worker's queue order. */
export const PRIORITY_QUEUE_PLANS: readonly PlanName[] = PLAN_NAMES.filter((plan) =>
  hasFeature(plan, 'queue.priority'),
);
