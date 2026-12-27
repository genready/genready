/**
 * The rules that a scan has no answer for, because the check behind them did
 * not finish. A finding of such a rule is not fixed when the scan does not
 * show it, so its stored row stays as it is.
 */
import { BASIC_FALLBACK } from '@shared/extractableContent';
import { AI_ACCESS_RULE, AI_TRAINING_RULE } from '@shared/findings/rules';
import { isCheckError, robotsAccessUnverified, type SiteChecks } from '@shared/siteChecks';
import {
  AI_USAGE_KEY,
  agentStandardActionId,
  aiUsageUnread,
  markdownCoverage,
  markdownUndecided,
  MD_KEY,
} from '../siteChecks/agentStandards';
import { fingerprint, siteTarget } from './fingerprint';

const EXTRACTABLE_CONTENT_RULE = 'crawl.extractable_content.low';

type SiteCheckKey = Exclude<keyof SiteChecks, 'version' | 'computedAt'>;

const CONTENT_SIGNAL_RULES = [
  'agent_readiness.content_signal.missing',
  'agent_readiness.content_signal.invalid',
];

/** Not fixed while too many pages gave no answer. See markdownUndecided. */
const MARKDOWN_PAGE_RULES = [
  'agent_readiness.markdown.partial_coverage',
  'agent_readiness.markdown.vary_missing',
];

/** The site checks that read the page reports, not a file of the site. */
export const PAGE_MEASURED_RULES = ['content.schema.template_gap', ...MARKDOWN_PAGE_RULES];

/** The rules of the actions that fixPlanService builds from each check. */
const RULES_OF_CHECK: Record<SiteCheckKey, readonly string[]> = {
  aiAccess: [AI_ACCESS_RULE, AI_TRAINING_RULE],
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
  if (markdownUndecided(checks)) {
    for (const rule of MARKDOWN_PAGE_RULES) rules.add(rule);
  }
  return rules;
}

/** The rules that the site checks of a run did answer, whatever its pages say. */
export function checkedSiteRules(checks: SiteChecks | null | undefined): Set<string> {
  const unchecked = uncheckedSiteRules(checks);
  return new Set(
    Object.values(RULES_OF_CHECK)
      .flat()
      .filter((rule) => !unchecked.has(rule)),
  );
}

/**
 * The fingerprints of site findings that a run has no answer for. The fix plan
 * has no action for them, so they stay as they are and none is opened. All
 * standards share one rule, so a standard without an answer is named here.
 */
export function undecidedSiteFindings(
  checks: SiteChecks | null | undefined,
  origin: string,
): Set<string> {
  if (!checks) return new Set();
  const keys: string[] = [];
  // No page sent markdown, and a page that gave no answer can be the one that does.
  if (markdownUndecided(checks) && markdownCoverage(checks)?.servedPages === 0) keys.push(MD_KEY);
  if (aiUsageUnread(checks)) keys.push(AI_USAGE_KEY);
  const rule = 'agent_readiness.standard.missing';
  return new Set(
    keys.map((key) => fingerprint(rule, siteTarget(origin), agentStandardActionId(key))),
  );
}

/** The same for the scan of one page, from the stored data of its report. */
export function uncheckedReportRules(deterministicData: unknown): Set<string> {
  const data = deterministicData as {
    crawlability_analysis?: { robotsAnalysis?: Parameters<typeof robotsAccessUnverified>[0] };
    extraction_method?: string | null;
    extractableContent?: unknown;
  } | null;
  const rules = new Set<string>();
  if (robotsAccessUnverified(data?.crawlability_analysis?.robotsAnalysis))
    rules.add(AI_ACCESS_RULE);
  if (data?.extraction_method === BASIC_FALLBACK || data?.extractableContent === null)
    rules.add(EXTRACTABLE_CONTENT_RULE);
  return rules;
}
