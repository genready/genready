/**
 * Merges aggregated per-page issues with failing site checks into one
 * impact-ranked action list. Impact tiers are honest High/Med/Low labels
 * derived from severity and page-type weights - never fabricated points.
 */
import type { AggregatedIssue } from './domainIssuesAggregator';
import { PAGE_TYPE_WEIGHTS } from './siteAnalysisService';
import type { PageType } from './pageTypeDetector';
import {
  AI_TRAINING_BOTS,
  isCheckError,
  type AgentStandardEntry,
  type AiAccessMapResult,
  type SiteChecks,
} from '@shared/siteChecks';
import { AI_TRAINING_ACTION_ID } from '@shared/findings/rules';
import { mdSiteFix } from '@shared/content/markdownForAgents';
import { AI_USAGE_PROBLEMS_METRIC, combinedProblems } from '@shared/aiUsagePreferences';
import type { Confidence, SectionSnapshot } from '@shared/sections';
import type { FixPlanCategory, Severity } from '@shared/fixChecklist';
import { pageTypeLabel } from '@shared/siteGrades';
import {
  AI_USAGE_KEY,
  agentStandardActionId,
  aiUsageUnread,
  markdownUndecided,
  MD_KEY,
} from './siteChecks/agentStandards';
import { setBounded } from '../utils/setBounded';

/** "1 page" / "12 pages". */
function pageCount(n: number): string {
  return `${n} ${n === 1 ? 'page' : 'pages'}`;
}

export type { Severity };
export type ImpactTier = 'high' | 'medium' | 'low';

export interface FixPlanAction {
  id: string;
  source: 'issue' | 'site_check';
  title: string;
  /**
   * Subject of the action, using the same vocabulary as the page-scoped
   * checklist's ChecklistItem.metric ('AI Access Rules', 'Links to Sources').
   *
   * `title` is a sentence built for humans and `id` is a slug, so neither can
   * be joined against reliably. Consumers correlating a site-scoped action
   * with the page-scoped finding for the same check, or resolving a help
   * article, key off this. Several actions can share one metric when a single
   * subject needs more than one fix (llms.txt is missing vs malformed vs
   * thin); `id` remains the unique key.
   */
  metric: string;
  severity: Severity;
  impactTier: ImpactTier;
  category: FixPlanCategory;
  affectedPageCount: number;
  // Whether affectedPageCount is a measured fact or an extrapolation.
  // Mirrors AggregatedIssue.confidence; site-check actions carry exact,
  // unextrapolated scanned counts and are always 'exact'.
  confidence: Confidence;
  problem: string;
  fix: string;
  verifyUrls: string[];
}

export interface FixPlan {
  actions: FixPlanAction[];
  generatedAt: string;
}

export interface BuildFixPlanInput {
  issues: AggregatedIssue[];
  checks: SiteChecks | null;
  sections: SectionSnapshot[] | null;
}

const SEVERITY_RANK: Record<Severity, number> = { critical: 0, high: 1, medium: 2, low: 3 };
const VERIFY_URL_CAP = 50;

function weightOf(pageType: string | undefined): number {
  return PAGE_TYPE_WEIGHTS[(pageType ?? 'informational') as PageType] ?? 1.0;
}

// Impact is judged as a share of the site, not an absolute count. Absolute
// thresholds cannot serve both a 40-page marketing site and a 14,000-page one:
// any bar low enough to discriminate on the former promotes everything on the
// latter. Numerator and denominator are both in weighted-page units so the
// ratio is unit-consistent.
const HIGH_IMPACT_SITE_SHARE = 0.05;
const MEDIUM_IMPACT_SITE_SHARE = 0.2;

// Legacy fallback: when there is no usable site-wide denominator (no sections,
// or a section list summing to zero weighted pages), estimatedCount reports
// exact scanned counts rather than extrapolated ones (see
// domainIssuesAggregator's partial-section short-circuit) - precisely the
// regime the original, pre-extrapolation thresholds were tuned against.
const LEGACY_HIGH_IMPACT_WEIGHTED_PAGES = 6;
const LEGACY_MEDIUM_IMPACT_WEIGHTED_PAGES = 12;

// Scanned pages that never got a section (manually-added URLs pasted in
// during curation) bucket under the '__none__' signature in
// domainIssuesAggregator.ts. That bucket has no matching SectionSnapshot, so
// it never appears in `sections` - but it still produces a bySection entry on
// every issue it contributes to, and that entry's prevalence.sectionSize is
// always the total count of unsectioned pages scanned for the whole domain
// (estimatePrevalence forces `partial: true` for '__none__', which pins
// estimatedCount and sectionSize to the exact scanned count, not an
// extrapolation). That number is identical on every issue that carries such
// an entry, so take it from the first one found - summing across issues would
// multiply a single domain-wide count by however many issues happen to touch
// unsectioned pages.
function unsectionedScannedPages(issues: AggregatedIssue[]): number {
  for (const issue of issues) {
    const none = issue.bySection.find((section) => section.signature === '__none__');
    if (none) return none.prevalence.sectionSize;
  }
  return 0;
}

// Sum of every section's totalPages x its page-type weight, across the whole
// analysed site - not just the sections a given issue's bySection touches.
// A section with no findings still counts toward the site's size: an issue
// affecting 1,240 of 13,919 pages is a smaller share than one affecting 1,240
// of 1,300, and the denominator has to reflect that.
//
// Unsectioned scanned pages are folded in too, weighted at 1.0 (weightOf's
// informational fallback for an unknown page type). Without this, those
// pages still land in weightedImpact's numerator via a '__none__' bySection
// entry but never in the denominator, so numerator and denominator describe
// different populations and the share is inflated. On a small site (the free
// plan's page cap is 10) a handful of manually-added URLs can be half the
// entire scan, enough to shift the share past a tier boundary.
function siteWeightedPages(sections: SectionSnapshot[] | null, unsectionedPages: number): number {
  const sectioned = (sections ?? []).reduce(
    (sum, s) => sum + s.totalPages * weightOf(s.pageType),
    0,
  );
  return sectioned + unsectionedPages * weightOf(undefined);
}

function impactTier(
  severity: Severity,
  weightedImpact: number,
  totalWeightedPages: number,
): ImpactTier {
  if (severity === 'critical') return 'high';

  if (totalWeightedPages > 0) {
    const share = weightedImpact / totalWeightedPages;
    if (severity === 'high') return share >= HIGH_IMPACT_SITE_SHARE ? 'high' : 'medium';
    if (severity === 'medium') return share >= MEDIUM_IMPACT_SITE_SHARE ? 'medium' : 'low';
    return 'low';
  }

  if (severity === 'high') {
    return weightedImpact >= LEGACY_HIGH_IMPACT_WEIGHTED_PAGES ? 'high' : 'medium';
  }
  if (severity === 'medium') {
    return weightedImpact >= LEGACY_MEDIUM_IMPACT_WEIGHTED_PAGES ? 'medium' : 'low';
  }
  return 'low';
}

function slugify(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

type RankedAction = FixPlanAction & { weightedImpact: number };

function issueActions(issues: AggregatedIssue[], totalWeightedPages: number): RankedAction[] {
  return issues.map((issue): RankedAction => {
    // Derived from the extrapolated per-section totals, not the capped
    // examplePages sample: a metric flagged on more pages than the example
    // cap must still rank by how many pages are actually affected, not by
    // how many happened to be scanned.
    const weightedImpact = issue.bySection.reduce(
      (sum, section) => sum + weightOf(section.pageType) * section.prevalence.estimatedCount,
      0,
    );
    // Mirrors formatAffectedCount's convention on the client: an exact count
    // states a fact, anything extrapolated from a sample carries a leading
    // tilde so the title never reads with more certainty than it has. This
    // line renders unchanged from before section-scoped analysis existed -
    // exactly why it kept stating affectedPageCount as fact after the branch
    // changed that field's meaning to (sometimes) extrapolated.
    const countPrefix = issue.confidence === 'exact' ? '' : '~';
    return {
      id: `issue-${slugify(issue.metric)}`,
      source: 'issue',
      title: `Fix ${issue.metric} (${countPrefix}${pageCount(issue.affectedPageCount)})`,
      metric: issue.metric,
      severity: issue.maxSeverity,
      impactTier: impactTier(issue.maxSeverity, weightedImpact, totalWeightedPages),
      category: issue.category,
      affectedPageCount: issue.affectedPageCount,
      confidence: issue.confidence,
      problem: issue.commonProblem,
      fix: issue.commonFix,
      verifyUrls: issue.examplePages.slice(0, VERIFY_URL_CAP).map((p) => p.url),
      weightedImpact,
    };
  });
}

/** Broken Content-Signal lines matter whether or not the standard counts as detected. */
function aiUsageProblemActions(standard: AgentStandardEntry): RankedAction[] {
  const problems = combinedProblems(standard.aiUsageIssues ?? []);
  if (!problems) return [];
  return [
    {
      id: 'check-ai-usage-problems',
      metric: AI_USAGE_PROBLEMS_METRIC,
      source: 'site_check',
      title: 'Fix the Content-Signal lines in robots.txt',
      severity: problems.severity,
      impactTier: 'low',
      category: 'agent_readiness',
      affectedPageCount: 0,
      confidence: 'exact',
      problem: problems.problem,
      fix: problems.fix,
      verifyUrls: [],
      weightedImpact: 0,
    },
  ];
}

/** Markdown for agents is per route: a detected site can still miss pages. */
function markdownCoverageActions(standard: AgentStandardEntry): RankedAction[] {
  const c = standard.coverage;
  if (!c) return [];
  const actions: RankedAction[] = [];
  const base = {
    metric: standard.label,
    source: 'site_check' as const,
    severity: 'low' as const,
    impactTier: 'low' as const,
    category: 'agent_readiness' as const,
    confidence: 'exact' as const,
    weightedImpact: 0,
  };
  if (c.failingPagesTotal > 0) {
    actions.push({
      ...base,
      id: 'check-markdown-coverage',
      title: `Send markdown on all pages (${c.servedPages} of ${c.checkedPages} now)`,
      affectedPageCount: c.failingPagesTotal,
      problem: `${c.failingPagesTotal} of ${pageCount(c.checkedPages)} ${c.failingPagesTotal === 1 ? 'does' : 'do'} not send a markdown version.`,
      fix: standard.fix,
      verifyUrls: c.failingPages.map((p) => p.url).slice(0, VERIFY_URL_CAP),
    });
  }
  if (c.varyMissingTotal > 0) {
    actions.push({
      ...base,
      id: 'check-markdown-vary',
      title: 'Add Vary: Accept to markdown responses',
      affectedPageCount: c.varyMissingTotal,
      problem: `${pageCount(c.varyMissingTotal)} ${c.varyMissingTotal === 1 ? 'sends' : 'send'} markdown without Vary: Accept.`,
      fix: mdSiteFix({ state: 'vary' }),
      verifyUrls: c.varyMissingPages.slice(0, VERIFY_URL_CAP),
    });
  }
  return actions;
}

/** Blocked training crawlers are a choice. Only the other bots decide what AI search can read. */
function aiAccessAction({ bots, totalBlockedPages }: AiAccessMapResult): RankedAction {
  const isTraining = (bot: string) => (AI_TRAINING_BOTS as readonly string[]).includes(bot);
  const names = bots.map((b) => b.bot);
  const training = names.filter(isTraining).join(', ');
  const search = names.filter((bot) => !isTraining(bot)).join(', ');
  const base = {
    source: 'site_check' as const,
    // Same metric string the page-scoped checklist uses for this check.
    metric: 'AI Access Rules',
    category: 'crawlability' as const,
    affectedPageCount: totalBlockedPages,
    confidence: 'exact' as const,
    verifyUrls: [],
  };
  if (!search) {
    return {
      ...base,
      id: AI_TRAINING_ACTION_ID,
      title: `Decide if AI training crawlers may read your site (${pageCount(totalBlockedPages)})`,
      severity: 'low',
      impactTier: 'low',
      problem: `robots.txt blocks ${training} from parts of the site. That is a choice about AI training. It does not stop AI search from reading or citing your pages.`,
      fix: 'If you made this choice, change nothing. To allow AI training, remove the Disallow rules for these crawlers in robots.txt.',
      weightedImpact: 0,
    };
  }
  const alsoTraining = training
    ? ` It also blocks ${training}. That is a choice about AI training and does not change AI search.`
    : '';
  return {
    ...base,
    id: 'check-ai-access',
    title: `Unblock AI crawlers in robots.txt (${pageCount(totalBlockedPages)})`,
    severity: 'critical',
    impactTier: 'high',
    problem: `robots.txt blocks ${search} from parts of the site, making those pages invisible to AI search.${alsoTraining}`,
    fix: `Remove or narrow the Disallow rules for ${search} in robots.txt so AI search engines can read and cite these pages.`,
    weightedImpact: Number.MAX_SAFE_INTEGER,
  };
}

function checkActions(checks: SiteChecks): RankedAction[] {
  const actions: RankedAction[] = [];

  // Only what robots.txt blocks. The status is also 'fail' for a firewall block,
  // which has its own action from the pages (the Firewall issue): robots.txt
  // cannot correct it.
  if (!isCheckError(checks.aiAccess) && checks.aiAccess.totalBlockedPages > 0) {
    actions.push(aiAccessAction(checks.aiAccess));
  }

  if (!isCheckError(checks.llmsTxt)) {
    if (!checks.llmsTxt.present) {
      actions.push({
        id: 'check-llms-txt-missing',
        source: 'site_check',
        metric: 'LLMs.txt',
        title: 'Add an llms.txt file',
        severity: 'high',
        impactTier: 'high',
        category: 'discovery',
        affectedPageCount: 0,
        confidence: 'exact',
        problem: 'No llms.txt found. AI agents have no curated map of your most important content.',
        fix: 'Publish /llms.txt: an H1 with your site name, a blockquote summary, then H2 sections listing key pages as [name](url): description. Point links at markdown versions of those pages where you have them.',
        verifyUrls: [],
        weightedImpact: 0,
      });
    } else {
      const conformance = checks.llmsTxt.conformance;

      // A file agents cannot parse is a separate problem from a thin one, and
      // has to be fixed first, so it gets its own action.
      if (conformance && conformance.level !== 'exemplary' && conformance.findings.length > 0) {
        const blocking = conformance.level === 'malformed';
        actions.push({
          id: 'check-llms-txt-conformance',
          source: 'site_check',
          metric: 'LLMs.txt',
          title: blocking
            ? 'Fix the structure of your llms.txt'
            : 'Tighten your llms.txt against the spec',
          severity: blocking ? 'high' : 'low',
          impactTier: blocking ? 'high' : 'low',
          category: 'discovery',
          affectedPageCount: 0,
          confidence: 'exact',
          problem: blocking
            ? `llms.txt does not follow the llms.txt spec, so agents may not be able to read it. ${conformance.findings[0].message}`
            : conformance.findings[0].message,
          fix: conformance.findings.map((f) => f.message).join(' '),
          verifyUrls: checks.llmsTxt.sourceUrl ? [checks.llmsTxt.sourceUrl] : [],
          weightedImpact: blocking ? 5 : 1,
        });
      }

      if (checks.llmsTxt.status === 'warn') {
        const missing = checks.llmsTxt.topPagesMissing.length;
        const stale = checks.llmsTxt.staleEntries.length;
        actions.push({
          id: 'check-llms-txt-coverage',
          source: 'site_check',
          metric: 'LLMs.txt',
          title: 'Expand llms.txt coverage',
          severity: 'medium',
          impactTier: missing > 0 ? 'medium' : 'low',
          category: 'discovery',
          affectedPageCount: missing,
          confidence: 'exact',
          problem: `llms.txt exists but ${missing} top pages are missing and ${stale} listed entries point to pages that are no longer live.`,
          fix: 'Add your key pages to llms.txt and remove entries that no longer resolve. Links to other sites are fine and do not need removing.',
          verifyUrls: [],
          weightedImpact: missing,
        });
      }
    }
  }

  if (!isCheckError(checks.schemaConsistency)) {
    for (const gap of checks.schemaConsistency.gaps) {
      actions.push({
        id: `check-schema-${slugify(gap.pageType)}-${slugify(gap.expectedType)}`,
        source: 'site_check',
        title: `Add ${gap.expectedType} schema to ${pageTypeLabel(gap.pageType).toLowerCase()} pages (${pageCount(gap.missingCount)})`,
        // Same metric string the page-scoped checklist uses for JSON-LD.
        metric: 'Schema Markup',
        severity: 'medium',
        // gap.missingCount is a raw scanned-page count from a separate,
        // unextrapolated check - never expressed in site-relative-share
        // terms - so this stays on the legacy absolute scale unconditionally.
        impactTier: impactTier('medium', gap.missingCount * 1.5, 0),
        category: 'content',
        affectedPageCount: gap.missingCount,
        confidence: 'exact',
        problem: `${gap.withCount} ${gap.pageType} pages declare ${gap.expectedType} schema but ${gap.missingCount} do not - likely a template gap.`,
        fix: `Add ${gap.expectedType} JSON-LD to the ${gap.pageType} template so every page of this type carries it.`,
        verifyUrls: gap.missingUrls.slice(0, VERIFY_URL_CAP),
        weightedImpact: gap.missingCount * 1.5,
      });
    }
  }

  if (!isCheckError(checks.agentStandards)) {
    for (const standard of checks.agentStandards.standards) {
      actions.push(...aiUsageProblemActions(standard));
      if (standard.detected) {
        actions.push(...markdownCoverageActions(standard));
        continue;
      }
      const { checkedPages = 0, unknownPages = 0 } = standard.coverage ?? {};
      // Too many pages gave no answer, so we do not know if the site has it.
      if (standard.key === MD_KEY && markdownUndecided(checks)) continue;
      if (standard.key === AI_USAGE_KEY && aiUsageUnread(checks)) continue;
      actions.push({
        id: agentStandardActionId(standard.key),
        metric: standard.label,
        source: 'site_check',
        title: `Adopt ${standard.label}`,
        severity: 'low',
        impactTier: 'low',
        category: 'agent_readiness',
        affectedPageCount: 0,
        confidence: 'exact',
        problem:
          unknownPages > 0
            ? `The ${pageCount(checkedPages)} that we could check ${checkedPages === 1 ? 'does' : 'do'} not send a markdown version.`
            : `${standard.label} not detected on this site.`,
        fix: standard.fix,
        verifyUrls: [],
        weightedImpact: 0,
      });
    }
  }

  return actions;
}

export function buildFixPlan(input: BuildFixPlanInput): FixPlan {
  const totalWeightedPages = siteWeightedPages(
    input.sections,
    unsectionedScannedPages(input.issues),
  );
  const all = [
    ...issueActions(input.issues, totalWeightedPages),
    ...(input.checks ? checkActions(input.checks) : []),
  ];

  all.sort(
    (a, b) =>
      SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity] ||
      b.weightedImpact - a.weightedImpact ||
      b.affectedPageCount - a.affectedPageCount,
  );

  return {
    actions: all.map(({ weightedImpact: _ignored, ...action }) => action),
    generatedAt: new Date().toISOString(),
  };
}

// Per-run cache: completed runs are immutable (same pattern as issueCountsCache).
const MAX_ENTRIES = 500;
const planCache = new Map<string, FixPlan>();

export function getCachedFixPlan(runId: string): FixPlan | null {
  return planCache.get(runId) ?? null;
}

export function setCachedFixPlan(runId: string, plan: FixPlan): void {
  setBounded(planCache, runId, plan, MAX_ENTRIES);
}

// Drop a single run's cached plan. Used when a site_analyses row is deleted
// (e.g. an admin reset) so a reused id can never serve a stale plan.
export function deleteCachedFixPlan(runId: string): void {
  planCache.delete(runId);
}
