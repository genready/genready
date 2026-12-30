import {
  ANON_SCANS_PER_DAY_PER_IP,
  PLANS,
  PUBLIC_PLAN_NAMES,
  RESCANS_PER_SITE_PER_DAY,
  TRIAL_DAYS,
  AGENCY_TRIAL_SITE_CAP,
  PDF_EXPORTS_PER_HOUR,
  SOLD_PAID_PLAN_NAMES,
  hasFeature,
  planDisplayName,
  type PlanFamily,
  type SoldPaidPlan,
} from '@shared/plans';
import { CLIENT_USERS_PER_CLIENT } from '@shared/ee/agency';
import { BRIEFS_PER_MONTH, GAP_LIST_SIZE } from '@shared/aiGaps';
import { AI_ENGINES, MAX_TRACK_PROMPTS, SNAPSHOT_PROMPTS } from '@shared/aiTracking';
import { formatMoney, type DisplayCurrency } from '@/lib/currency';

/* ─── Plan families and sizes (all numbers come from PLANS) ─── */

export type PaidFamily = Extract<PlanFamily, 'pro' | 'agency'>;

export const PAID_FAMILIES: readonly PaidFamily[] = ['pro', 'agency'];

/** The sizes of a family on sale, smallest first. */
export const sizesOf = (family: PaidFamily): SoldPaidPlan[] =>
  SOLD_PAID_PLAN_NAMES.filter((key) => PLANS[key].family === family);

/** The size each card shows before a visitor picks one: the middle Pro, the smallest Agency. */
export const DEFAULT_SIZE: Record<PaidFamily, SoldPaidPlan> = {
  pro: 'pro3',
  agency: 'agency10',
};

export const siteWord = (n: number): string => `${n} ${n === 1 ? 'site' : 'sites'}`;

/** The smallest and largest site count of all paid plans, for page copy. */
const paidSites = SOLD_PAID_PLAN_NAMES.map((key) => PLANS[key].monitoredDomains);
export const SMALLEST_PAID_SITES = Math.min(...paidSites);
export const LARGEST_PAID_SITES = Math.max(...paidSites);

/** The line under the button for an account that already used its trial. */
export const PLAIN_TERMS = 'Billed today. Cancel anytime on the billing page.';

/* ─── Prices ─── */

/** The yearly price as a monthly figure, with cents: $290 a year is $24.17 a month, not $24. */
export function monthlyEquivalent(annualPrice: number): number {
  return Math.round((annualPrice / 12) * 100) / 100;
}

/* ─── Card bullets ─── */

// Cards compare sites and features only. Page caps, scan counts and API
// numbers are in the limits table (#fair-use), so a buyer reads one kind of
// number per card.
export function proBullets(sites: number): string[] {
  return [
    'Everything in Free',
    `${siteWord(sites)}, each with one site scan per week`,
    'Ready-to-commit robots.txt, llms.txt and JSON-LD',
    'Each new site scan shows which fixes worked and which still hold',
    'Search Console history and fix before/after',
    'AI visibility: see if AI answers name you, and where to add your site',
    'AI bot visits from Cloudflare: who came, who was refused',
    'PDF reports with score history',
    'Works with your AI agent (MCP and API)',
    'Priority queue: your scans start sooner when we are busy',
  ];
}

// Agency sells client sites, team seats, client logins, the white-label
// client report and priority support.
export function agencyBullets(sites: number, seats: number): string[] {
  return [
    'Everything in Pro',
    `${sites} client sites, each with one site scan per week`,
    `${seats} seats: you and ${seats - 1} colleagues`,
    'Read-only client logins under your name and colors',
    'White-label PDF report with your brand',
    'One PDF report for each client, across all of its sites',
    'Priority support',
  ];
}

export const FREE_BULLETS: string[] = [
  'Single page scans with full scores',
  'Google AI totals (28 days)',
  'JavaScript rendering gap: what AI crawlers never receive',
  'Agent Readiness checks',
  `${PLANS.free.monitoredDomains} site you can add and verify`,
  'Fix checklist on every scan',
  'Works with your AI agent (scores and fix list)',
];

export function bulletsFor(plan: SoldPaidPlan): string[] {
  const { family, monitoredDomains, seats } = PLANS[plan];
  return family === 'agency'
    ? agencyBullets(monitoredDomains, seats)
    : proBullets(monitoredDomains);
}

/* ─── Limits table ─── */

/** The value of one size of a plan: "$29" for "1 site". */
export interface SizeValue {
  value: string;
  sites: string;
}

export type CellValue = string | boolean | SizeValue[];

type PublicPlanName = (typeof PUBLIC_PLAN_NAMES)[number];
type PublicPlan = (typeof PLANS)[PublicPlanName];

interface FeatureRow {
  label: string;
  /** One value per column, in TABLE_COLUMNS order. */
  values: CellValue[];
}

export interface FeatureGroup {
  category: string;
  rows: FeatureRow[];
}

const fmt = (n: number) => n.toLocaleString('en-US');

/** "1, 3 or 5" */
function orList(values: readonly string[]): string {
  if (values.length < 2) return values.join('');
  return `${values.slice(0, -1).join(', ')} or ${values[values.length - 1]}`;
}

/** The sizes of Pro and of Agency share a column: seven columns were too many to read. */
export const TABLE_COLUMNS: readonly {
  name: string;
  plans: readonly PublicPlanName[];
  sizes?: string;
}[] = [
  { name: PLANS.free.label, plans: ['free'] },
  ...PAID_FAMILIES.map((family) => {
    const plans = sizesOf(family);
    return {
      name: PLANS[plans[0]].label,
      plans,
      sizes: `${orList(plans.map((key) => String(PLANS[key].monitoredDomains)))} sites`,
    };
  }),
];

/** One cell per column: the value of all its sizes, or "3, 5 or 10" from the smallest size up. */
const perPlan = (cell: (plan: PublicPlan, key: PublicPlanName) => string | boolean) =>
  TABLE_COLUMNS.map(({ plans }): CellValue => {
    const values = [...new Set(plans.map((key) => cell(PLANS[key], key)))];
    return values.length === 1 ? values[0] : orList(values.map(String));
  });

/** The same for large numbers, where each size has a line of its own. */
const perSize = (cell: (plan: PublicPlan) => string) =>
  TABLE_COLUMNS.map(({ plans }): CellValue => {
    const values = plans.map((key) => cell(PLANS[key]));
    if (new Set(values).size === 1) return values[0];
    return plans.map((key, i) => ({
      value: values[i],
      sites: siteWord(PLANS[key].monitoredDomains),
    }));
  });

const paidOnly = (value: string | boolean) => perPlan((p) => (p.monthlyPrice ? value : false));
const trackingOnly = (value: string) =>
  perPlan((_, key) => (hasFeature(key, 'tracking.citations') ? value : false));

// Only rows that differ between plans belong here. Every plan runs the same
// crawlability, content-intelligence, and agent-readiness checks (see the
// callout above the table) - listing 40+ identical checkmark rows added
// noise without helping anyone decide.
export function comparisonData(currency: DisplayCurrency): FeatureGroup[] {
  return [
    {
      category: 'Price',
      rows: [
        {
          label: 'Price a month',
          values: perSize((p) => (p.monthlyPrice ? formatMoney(p.monthlyPrice, currency) : 'Free')),
        },
        {
          label: 'Price a year (2 months free)',
          values: perSize((p) => (p.annualPrice ? formatMoney(p.annualPrice, currency) : '-')),
        },
        { label: `Free trial (${TRIAL_DAYS} days, card needed)`, values: paidOnly(true) },
      ],
    },
    {
      category: 'Single-Page Scans',
      rows: [
        {
          label: 'Scans with full scores',
          values: perPlan((p) =>
            p.scansPerDayPerUser ? `${p.scansPerDayPerUser} a day` : 'Unlimited',
          ),
        },
        { label: "What AI crawlers can't see (JS rendering gap)", values: perPlan(() => true) },
        {
          // The FAQ names all eight.
          label: 'Agent protocol checks (MCP, A2A, webMCP and 5 more)',
          values: perPlan(() => true),
        },
        { label: 'Fix checklist', values: perPlan(() => 'Every scan') },
        {
          label: 'Score history',
          values: perPlan((p) => (p.historyDays ? `${p.historyDays} days` : 'Unlimited')),
        },
        { label: 'Priority queue at busy times', values: paidOnly(true) },
      ],
    },
    {
      // Free is hard-blocked from whole-site analysis (siteAnalysesPerMonth: 0).
      category: 'Site scan',
      rows: [
        { label: 'Sites you can add', values: perPlan((p) => String(p.monitoredDomains)) },
        {
          label: 'Pages per site scan',
          values: perPlan((p) =>
            p.siteAnalysesPerMonth ? fmt(p.siteAnalysisPageCap) : 'Not included',
          ),
        },
        {
          // From the dashboard or from an agent: both use the same scan of the week.
          label: 'Site scans (dashboard or agent)',
          values: perPlan((p) => (p.siteAnalysesPerMonth ? '1 per site a week' : 'Not included')),
        },
        {
          label: 'Pages you can scan on a schedule',
          values: perPlan((p) => (p.scheduledScans ? fmt(p.scheduledScans) : 'None')),
        },
        { label: 'Score changes between site scans', values: paidOnly(true) },
      ],
    },
    {
      category: 'Team and clients',
      rows: [
        { label: 'Seats (you and your colleagues)', values: perPlan((p) => String(p.seats)) },
        {
          label: 'Read-only client logins',
          values: perPlan((p) =>
            p.family === 'agency' ? `${CLIENT_USERS_PER_CLIENT} for each client` : false,
          ),
        },
      ],
    },
    {
      category: 'Google Search Console',
      rows: [
        {
          label: 'Google numbers on the site page',
          values: perPlan((_, key) =>
            hasFeature(key, 'searchConsole.history')
              ? 'Search Console history and fix before/after'
              : 'Google AI totals (28 days)',
          ),
        },
      ],
    },
    {
      category: 'AI visibility',
      rows: [
        {
          label: `Free AI snapshot: ${SNAPSHOT_PROMPTS} questions in ${AI_ENGINES.length} AI engines, one time`,
          values: perPlan((_, key) =>
            hasFeature(key, 'tracking.citations') ? 'Tracking replaces it' : '1',
          ),
        },
        {
          label: `Questions we ask in ${AI_ENGINES.length} AI engines, 3 days a week`,
          values: trackingOnly(`Up to ${MAX_TRACK_PROMPTS} for each site`),
        },
        {
          label: 'Places where you can add your site, a new list each week',
          values: trackingOnly(`Up to ${GAP_LIST_SIZE}`),
        },
        {
          label: 'Plans for a place: post ideas, a pitch email or a page outline',
          values: trackingOnly(`${BRIEFS_PER_MONTH} for each site in a month`),
        },
      ],
    },
    {
      category: 'AI bot visits',
      rows: [
        {
          label: 'AI bots that came or were refused (the site must use the Cloudflare proxy)',
          values: perPlan((_, key) => hasFeature(key, 'analytics.aiBots')),
        },
      ],
    },
    {
      category: 'PDF Reports',
      rows: [
        { label: 'PDF export with score history', values: paidOnly(true) },
        {
          label: 'White-label PDF branding',
          values: perPlan((_, key) => hasFeature(key, 'report.whiteLabel')),
        },
        {
          // The server gate is the Agency family (requireAgencyPlan), not a feature flag.
          label: 'Client report (one PDF for each client)',
          values: perPlan((p) => p.family === 'agency'),
        },
        {
          label: 'PDF exports an hour (all PDF reports together)',
          values: paidOnly(String(PDF_EXPORTS_PER_HOUR)),
        },
      ],
    },
    {
      category: 'Your AI agent (MCP and API)',
      rows: [
        {
          label: 'Single-page scans by your agent, a month',
          values: perSize((p) => fmt(p.apiCallsPerMonth ?? 0)),
        },
        {
          label: 'Fix checks on your live site and fix files for your agent',
          values: paidOnly(true),
        },
      ],
    },
    {
      category: 'Support',
      rows: [
        {
          label: 'Priority support',
          values: perPlan((p) => p.family === 'agency'),
        },
      ],
    },
  ];
}

/* ─── FAQ ─── */

/** "3, 5 or 10": the seats of the sold Agency sizes, smallest first. */
const agencySeats = orList([...new Set(sizesOf('agency').map((key) => String(PLANS[key].seats)))]);

export const faqs = [
  {
    q: 'Do I need an account to scan a page?',
    a: `No. Without an account you get ${ANON_SCANS_PER_DAY_PER_IP} scans a day. Each report has the score, every sub-metric behind it, and the fix checklist: what's wrong, why it matters, and how to fix it. A free account gives you ${PLANS.free.scansPerDayPerUser} scans a day.`,
  },
  {
    q: 'What are fix files?',
    a: "Files you can commit as they are: a robots.txt that lets the AI search bots in and leaves your other rules alone, JSON-LD for the page you scanned, and an llms.txt built from your site scan. We only fill in what we measured. Anything we couldn't check, like an author's name, is marked for you to fill in. Every scan shows what the files would change; downloading them is part of every paid plan.",
  },
  {
    q: 'What is Agent Readiness and which plan includes it?',
    a: 'Every plan, including Free. It checks whether AI agents - not just AI search - can discover, query, and transact with your site, across eight emerging standards (MCP, A2A, webMCP, NLWeb, Markdown negotiation, Agent Skills, UCP, x402).',
  },
  {
    q: 'Is the JavaScript rendering check on the free plan?',
    a: 'Yes, on every scan including anonymous ones. We load your page as the raw HTML a crawler receives and again in a headless browser that runs your JavaScript, then report the gap as a percentage and name the framework. You need no account to see the number and the fixes.',
  },
  {
    q: 'What is the Site Health Report?',
    a: `A scan of the whole site instead of a single URL. We discover your pages, cluster the site into sections, and grade each one separately - including checks a single page can't answer, like which of 11 AI bots your robots.txt lets in and where structured data is missing by page template. It's part of every paid plan, not Free. You start a site scan on the site page or ask your AI agent to start it, once a week per site. The plan limits table above shows how many pages a site scan reads on each plan. Each scan is compared with the previous one, so you can see what changed. After a fix, re-scan just the pages behind an issue: up to ${RESCANS_PER_SITE_PER_DAY} times a day per site, without using the weekly run.`,
  },
  {
    q: 'How does my AI agent use GenReady, and what are the limits?',
    a: `Connect your agent over MCP or the API. It can do what you do in the dashboard. A site scan costs the same from the agent as from the dashboard: nothing extra. Single-page scans by the agent have a monthly allowance, shown in the plan limits table. Reading reports and findings uses no allowance. Free returns the scores and the fix list. Paid plans add fix checks, fix files and the text we extract. Scanning in the app has no cap on paid plans, and a fair-use limit of ${PLANS.free.scansPerDayPerUser} scans a day on Free. Monthly allowances do not roll over.`,
  },
  {
    q: 'Can I change plans or cancel anytime?',
    a: 'Yes. Change plan on the billing page. A move to a bigger plan, or from monthly to annual, applies at once. A move to a smaller plan, or from annual to monthly, applies when your paid period ends, so you keep what you paid for. If the smaller plan has fewer sites, you choose which sites stay active. The others pause and keep their data. You can cancel at any time. There are no contracts and no cancellation fees.',
  },
  {
    q: 'How does billing work?',
    a: 'Paid plans bill monthly or yearly. A year costs ten months, so you get two months free. Your billing starts when the free trial ends. We accept all major credit and debit cards, processed securely through Polar (polar.sh).',
  },
  {
    q: 'Is there a free trial?',
    a: `Paid plans start with a ${TRIAL_DAYS}-day free trial. You add a card to start it. The first charge is on day ${TRIAL_DAYS + 1}, and if you cancel before then you pay nothing. Each account gets one trial. An Agency trial covers up to ${AGENCY_TRIAL_SITE_CAP} sites, whatever size you pick. Free is free forever: up to ${PLANS.free.scansPerDayPerUser} scans a day, full scores, no credit card.`,
  },
  {
    q: 'What do the PDF reports look like?',
    a: "Paid plans can download a PDF of any report: score, crawlability and content breakdowns, fix checklist, and score history. On the Agency plans the PDFs are white-label: your branding replaces ours, so you can hand them straight to a client. Agency also makes one report for each client that covers all of the client's sites.",
  },
  {
    q: 'Who can use an Agency account?',
    a: `The owner and the colleagues the owner invites, up to the seats of the plan: ${agencySeats} including the owner. Colleagues work on all sites of the account. Only the owner manages billing and seats. Each client gets read-only logins, up to ${CLIENT_USERS_PER_CLIENT} for each client, and these never use a seat.`,
  },
  {
    q: 'Why should I pay for GenReady?',
    a: 'Scanning is free, and so is the list of fixes. Pay to follow your site: how often AI answers name you, which AI bots visit, a scan of the whole site once a week, and checks that each fix works on the live site.',
  },
];

/* ─── JSON-LD ─── */

// Derived from PLANS so the structured data search engines quote cannot
// drift from the plan config. Each offer carries its sized name, so the six
// paid offers are not three "Pro" and three "Agency".
export const OFFER_TIERS = PUBLIC_PLAN_NAMES.map((key) => {
  const p = PLANS[key];
  return {
    name: planDisplayName(key),
    price: String(p.monthlyPrice),
    description: p.monthlyPrice
      ? `${siteWord(p.monitoredDomains)}, each with one site scan per week. ${p.description}`
      : `Single page scans with full scores, ${siteWord(p.monitoredDomains)}, fix checklist on every scan`,
  };
});
