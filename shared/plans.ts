/**
 * Plan configuration - single source of truth for all plan limits.
 *
 * To add/change a plan, just edit this file. Everything else
 * (usage checks, pricing page, API limits) reads from here.
 */

export interface PlanLimits {
  /** Monthly report limit (web UI). null = unlimited / not enforced */
  reportsPerMonth: number | null;
  /** Daily report limit (web UI). null = not daily-throttled */
  reportsPerDay: number | null;
  /** Monthly API credit limit (API v1 /analyze calls). null = unlimited */
  apiCreditsPerMonth: number | null;
}

export interface PlanConfig extends PlanLimits {
  label: string;
  /** Short description of the plan */
  description: string;
  /** Monthly price in USD. 0 = free, null = not publicly sold */
  monthlyPrice: number | null;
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
    apiCreditsPerMonth: 0,
    monthlyPrice: 0,
    display: {
      reports: '1 per day + 5 welcome',
      apiCredits: '',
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
    monthlyPrice: 9,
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
    monthlyPrice: 29,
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
    monthlyPrice: 99,
    display: {
      reports: '3,000',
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
    monthlyPrice: null,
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
    };
  }
  return {
    reportsPerMonth: config.reportsPerMonth,
    reportsPerDay: config.reportsPerDay,
    apiCreditsPerMonth: config.apiCreditsPerMonth,
  };
}

export function isUnlimitedPlan(plan: string | undefined | null): boolean {
  const limits = getPlanLimits(plan);
  return (
    limits.reportsPerMonth === null &&
    limits.reportsPerDay === null &&
    limits.apiCreditsPerMonth === null
  );
}
