/**
 * Plan configuration — single source of truth for all plan limits.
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
    exportPdf: boolean;
    teamMembers: string;
    scheduledMonitoring: string;
  };
}

export const PLANS = {
  free: {
    label: 'Free',
    reportsPerMonth: 10,
    apiCreditsPerMonth: 5,
    monthlyPrice: 0,
    display: {
      reports: '10',
      apiCredits: '5 trial',
      overageReport: 'Not available',
      overageApi: 'Not available',
      support: 'Community',
      history: '30 days',
      exportPdf: false,
      teamMembers: '1',
      scheduledMonitoring: '❌',
    },
  },
  starter: {
    label: 'Starter',
    reportsPerMonth: 100,
    apiCreditsPerMonth: 20,
    monthlyPrice: 19.99,
    display: {
      reports: '100',
      apiCredits: '20',
      overageReport: '$0.05',
      overageApi: '$0.08',
      support: 'Email',
      history: '90 days',
      exportPdf: true,
      teamMembers: '1',
      scheduledMonitoring: '❌',
    },
  },
  pro: {
    label: 'Pro',
    reportsPerMonth: 500,
    apiCreditsPerMonth: 200,
    monthlyPrice: 49.99,
    display: {
      reports: '500',
      apiCredits: '200',
      overageReport: '$0.03',
      overageApi: '$0.05',
      support: 'Priority email',
      history: '1 year',
      exportPdf: true,
      teamMembers: '3',
      scheduledMonitoring: 'Weekly',
    },
  },
  business: {
    label: 'Business',
    reportsPerMonth: 2000,
    apiCreditsPerMonth: 2000,
    monthlyPrice: 99.99,
    display: {
      reports: '2,000',
      apiCredits: '2,000',
      overageReport: '$0.025',
      overageApi: '$0.03',
      support: 'Priority email',
      history: 'Unlimited',
      exportPdf: true,
      teamMembers: '10',
      scheduledMonitoring: 'Daily',
    },
  },
  internal: {
    label: 'Internal',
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
      exportPdf: true,
      teamMembers: 'Unlimited',
      scheduledMonitoring: 'Any',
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
