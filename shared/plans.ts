/**
 * Plan configuration - single source of truth for all plan limits.
 *
 * To add/change a plan, just edit this file. Everything else
 * (usage checks, pricing page, API limits) reads from here.
 */

export interface PlanLimits {
  /** Monthly report limit (web UI). null = unlimited */
  reportsPerMonth: number | null;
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
    description: 'Try GenReady with 10 reports per month. No credit card required.',
    reportsPerMonth: 10,
    apiCreditsPerMonth: 10,
    monthlyPrice: 0,
    display: {
      reports: '10',
      apiCredits: '10 trial',
      overageReport: '—',
      overageApi: '—',
      support: 'Community',
      history: '30 days',
    },
  },
  starter: {
    label: 'Starter',
    description: 'For website owners who want to monitor and improve their AI readiness regularly.',
    reportsPerMonth: 100,
    apiCreditsPerMonth: 100,
    monthlyPrice: 9,
    display: {
      reports: '100',
      apiCredits: '100',
      overageReport: '—',
      overageApi: '—',
      support: 'Email',
      history: '90 days',
    },
  },
  pro: {
    label: 'Pro',
    description: 'For SEO professionals and agencies managing multiple websites for AI search visibility.',
    reportsPerMonth: 250,
    apiCreditsPerMonth: 250,
    monthlyPrice: 19,
    display: {
      reports: '250',
      apiCredits: '250',
      overageReport: '—',
      overageApi: '—',
      support: 'Priority email',
      history: '1 year',
    },
  },
  business: {
    label: 'Business',
    description: 'For teams and enterprises running AI readiness at scale with API integrations and priority support.',
    reportsPerMonth: 1000,
    apiCreditsPerMonth: 1000,
    monthlyPrice: 49,
    display: {
      reports: '1,000',
      apiCredits: '1,000',
      overageReport: '—',
      overageApi: '—',
      support: 'Priority email',
      history: 'Unlimited',
    },
  },
  internal: {
    label: 'Internal',
    description: 'Internal use only.',
    reportsPerMonth: null,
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
export const PUBLIC_PLAN_NAMES = PLAN_NAMES.filter((n) => n !== 'internal') as Exclude<PlanName, 'internal'>[];

export function getPlanLimits(plan: string | undefined | null): PlanLimits {
  const key = (plan ?? 'free') as PlanName;
  const config = PLANS[key];
  if (!config) {
    // Unknown plan → fall back to free
    return { reportsPerMonth: PLANS.free.reportsPerMonth, apiCreditsPerMonth: PLANS.free.apiCreditsPerMonth };
  }
  return { reportsPerMonth: config.reportsPerMonth, apiCreditsPerMonth: config.apiCreditsPerMonth };
}

export function isUnlimitedPlan(plan: string | undefined | null): boolean {
  const limits = getPlanLimits(plan);
  return limits.reportsPerMonth === null && limits.apiCreditsPerMonth === null;
}
