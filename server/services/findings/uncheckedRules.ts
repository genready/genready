/**
 * The rules that a scan has no answer for, because the check behind them did
 * not finish. A finding of such a rule is not fixed when the scan does not
 * show it, so its stored row stays as it is.
 */
import { isCheckError, type SiteChecks } from '@shared/siteChecks';
import { AI_USAGE_KEY } from '../siteChecks/agentStandards';

type SiteCheckKey = Exclude<keyof SiteChecks, 'version' | 'computedAt'>;

const AI_ACCESS_RULE = 'crawl.robots.ai_blocked';
const CONTENT_SIGNAL_RULES = [
  'agent_readiness.content_signal.missing',
  'agent_readiness.content_signal.invalid',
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
  if (checks && contentSignalUnread(checks)) {
    for (const rule of CONTENT_SIGNAL_RULES) rules.add(rule);
  }
  return rules;
}

/** The agent standards check reads robots.txt too, and it has an answer without the file. */
function contentSignalUnread({ aiAccess, agentStandards }: SiteChecks): boolean {
  if (!isCheckError(aiAccess) || isCheckError(agentStandards)) return false;
  const entry = agentStandards.standards.find((s) => s.key === AI_USAGE_KEY);
  return entry?.aiUsageIssues === undefined;
}

/** The same for the scan of one page, from the stored data of its report. */
export function uncheckedReportRules(deterministicData: unknown): Set<string> {
  const robots = (
    deterministicData as {
      crawlability_analysis?: {
        robotsAnalysis?: { status?: string; blockedGenerativeAgents?: unknown[] };
      };
    } | null
  )?.crawlability_analysis?.robotsAnalysis;
  const hasAnswer = robots?.status === 'Pass' || (robots?.blockedGenerativeAgents ?? []).length > 0;
  return new Set(hasAnswer ? [] : [AI_ACCESS_RULE]);
}
