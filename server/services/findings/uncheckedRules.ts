/**
 * The rules that a scan has no answer for, because the check behind them did
 * not finish. A finding of such a rule is not fixed when the scan does not
 * show it, so its stored row stays as it is.
 */
import { isCheckError, robotsAccessUnverified, type SiteChecks } from '@shared/siteChecks';
import {
  AI_USAGE_KEY,
  agentStandardActionId,
  aiUsageUnread,
  markdownCoverage,
  MD_KEY,
} from '../siteChecks/agentStandards';
import { fingerprint, siteTarget } from './fingerprint';

type SiteCheckKey = Exclude<keyof SiteChecks, 'version' | 'computedAt'>;

const AI_ACCESS_RULE = 'crawl.robots.ai_blocked';
const CONTENT_SIGNAL_RULES = [
  'agent_readiness.content_signal.missing',
  'agent_readiness.content_signal.invalid',
];

/** An unknown page can be the one with the problem, so without it these are not fixed. */
const MARKDOWN_PAGE_RULES = [
  'agent_readiness.markdown.partial_coverage',
  'agent_readiness.markdown.vary_missing',
];

/** The rules of the actions that fixPlanService builds from each check. */
const RULES_OF_CHECK: Record<SiteCheckKey, readonly string[]> = {
  aiAccess: [AI_ACCESS_RULE],
  llmsTxt: [
    'discovery.llms_txt.missing',
    'discovery.llms_txt.malformed',
    'discovery.llms_txt.thin',
  ],
  schemaConsistency: ['content.schema.template_gap'],
  agentStandards: [
    'agent_readiness.standard.missing',
    'agent_readiness.markdown.partial_coverage',
    'agent_readiness.markdown.vary_missing',
    'agent_readiness.content_signal.invalid',
  ],
};

/** `checks` is null when the site checks of a run failed as a whole. */
export function uncheckedSiteRules(checks: SiteChecks | null | undefined): Set<string> {
  const keys = Object.keys(RULES_OF_CHECK) as SiteCheckKey[];
  const failed = keys.filter((key) => !checks || isCheckError(checks[key]));
  const rules = new Set(failed.flatMap((key) => RULES_OF_CHECK[key]));
  if (checks && aiUsageUnread(checks)) {
    for (const rule of CONTENT_SIGNAL_RULES) rules.add(rule);
  }
  if ((markdownCoverage(checks)?.unknownPages ?? 0) > 0) {
    for (const rule of MARKDOWN_PAGE_RULES) rules.add(rule);
  }
  return rules;
}

/**
 * The fingerprints of site findings that a run cannot decide on, seen or not.
 * All standards share one rule, so a standard without an answer is named here.
 */
export function undecidedSiteFindings(
  checks: SiteChecks | null | undefined,
  origin: string,
): Set<string> {
  if (!checks) return new Set();
  const keys: string[] = [];
  // No page sent markdown and a page gave no answer: it can be the one that does.
  const coverage = markdownCoverage(checks);
  if (coverage && coverage.servedPages === 0 && coverage.unknownPages > 0) keys.push(MD_KEY);
  if (aiUsageUnread(checks)) keys.push(AI_USAGE_KEY);
  const rule = 'agent_readiness.standard.missing';
  return new Set(
    keys.map((key) => fingerprint(rule, siteTarget(origin), agentStandardActionId(key))),
  );
}

/** The same for the scan of one page, from the stored data of its report. */
export function uncheckedReportRules(deterministicData: unknown): Set<string> {
  const crawl = (
    deterministicData as {
      crawlability_analysis?: { robotsAnalysis?: Parameters<typeof robotsAccessUnverified>[0] };
    } | null
  )?.crawlability_analysis;
  return new Set(robotsAccessUnverified(crawl?.robotsAnalysis) ? [AI_ACCESS_RULE] : []);
}
