/**
 * Projects what we already produce into the Finding contract.
 *
 * The page checklist and the site fix plan stay exactly as they are; findings
 * are a second view of the same analysis, keyed by rule instead of by display
 * name. Nothing here re-runs analysis or invents a number.
 *
 * Two deliberate limits while findings are derived from checklist items rather
 * than from the raw analysis:
 *   - `evidence.measured` is left empty. The numbers exist in the report, but
 *     parsing them back out of prose would be guessing.
 *   - assertions use the default bots and paths for a rule. More detail per
 *     finding (which schema type) arrives when findings are projected from the
 *     checks themselves.
 *
 * The item's own `problem` string can quote the scanned page, so it is carried
 * as an untrusted excerpt and never as our prose. `fix` is our instruction
 * text; where a generator interpolates page text into it (heading names, for
 * example) it is sanitized the same way.
 */
import type { ChecklistItem } from '@shared/fixChecklist';
import {
  FINDING_SCHEMA_VERSION,
  type Assertion,
  type Finding,
  type Locator,
  type VerifySpec,
} from '@shared/findings/contract';
import {
  AI_TRAINING_ACTION_ID,
  ruleForChecklistItem,
  ruleForFixPlanAction,
  type Rule,
} from '@shared/findings/rules';
import { AI_BOTS, AI_SEARCH_BOTS } from '@shared/siteChecks';
import type { FixPlanAction } from '../fixPlanService';
import { fingerprint, findingId, normalizeTarget, siteTarget } from './fingerprint';

const MAX_EXCERPT_LENGTH = 160;
const MAX_ASSERTION_URLS = 3;
/** Content scores run 0-10 and the checklist fires below 8. */
const RESCORE_PASS_AT = 8;

function sanitize(value: unknown, maxLength: number): string {
  if (typeof value !== 'string') return '';
  return (
    value
      .replace(/[\u200B-\u200F\u202A-\u202E\u2060-\u2069\uFEFF]/g, '')
      // eslint-disable-next-line no-control-regex
      .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/g, '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, maxLength)
  );
}

function originOf(url: string): string {
  try {
    return new URL(url).origin;
  } catch {
    return url;
  }
}

/** Path and query: crawlers match robots.txt rules against both. */
function robotsPath(url: string): string {
  try {
    const { pathname, search } = new URL(url);
    return pathname + search;
  } catch {
    return '/';
  }
}

/**
 * The bots a robots.txt finding is about, so that "verified" means the next
 * scan does not show it again. A site finding covers every bot we check. A page
 * finding covers the search and assistant bots, and any bot that it names: a
 * report from before the two kinds were apart can name a training crawler.
 */
function robotsBots(level: Finding['scope']['level'], problem: string): string[] {
  if (level !== 'page') return [...AI_BOTS];
  return AI_BOTS.filter(
    (bot) => (AI_SEARCH_BOTS as readonly string[]).includes(bot) || problem.includes(bot),
  );
}

/** Assertions that can be built from the rule, the URLs and the bots alone. */
function defaultAssertions(rule: Rule, urls: string[], bots: string[]): Assertion[] {
  const [primary] = urls;
  if (!primary) return [];
  const origin = originOf(primary);

  switch (rule.id) {
    case 'crawl.robots.ai_blocked':
      return urls
        .slice(0, MAX_ASSERTION_URLS)
        .map(robotsPath)
        .flatMap((path) => bots.map((bot) => ({ check: 'robots_allows' as const, bot, path })));
    case 'crawl.meta.restrictive':
      return (['noai', 'noimageai', 'noindex'] as const).map((token) => ({
        check: 'meta_robots_lacks' as const,
        url: primary,
        token,
      }));
    case 'crawl.sitemap.invalid':
      return [{ check: 'sitemap_valid', url: `${origin}/sitemap.xml` }];
    case 'crawl.https.missing':
      return [{ check: 'https_enabled', url: primary }];
    case 'crawl.images.alt_missing':
      return [{ check: 'alt_text_coverage', url: primary, minPercent: 100 }];
    case 'content.headings.structure':
      return [{ check: 'h1_count', url: primary, eq: 1 }];
    case 'content.schema.missing':
      return [{ check: 'jsonld_present', url: primary }];
    case 'content.schema.template_gap':
      return urls
        .slice(0, MAX_ASSERTION_URLS)
        .map((url) => ({ check: 'jsonld_present' as const, url }));
    case 'discovery.llms_txt.missing':
      return [{ check: 'llms_txt_present', url: `${origin}/llms.txt` }];
    case 'discovery.llms_txt.malformed':
    case 'discovery.llms_txt.thin':
      return [{ check: 'llms_txt_conformance', url: `${origin}/llms.txt`, minLevel: 'conformant' }];
    default:
      return [];
  }
}

function verifyFor(rule: Rule, urls: string[], bots: string[]): VerifySpec {
  if (rule.verifyMode === 'assert') {
    const assertions = defaultAssertions(rule, urls, bots);
    if (assertions.length > 0) return { mode: 'assert', assertions };
    // A rule that claims assert but cannot build one here must not pretend.
    return { mode: 'manual', guidance: `Re-check ${rule.metric} on the affected pages.` };
  }
  if (rule.verifyMode === 'rescore') {
    return { mode: 'rescore', metricKey: rule.metricKey ?? rule.metric, passAt: RESCORE_PASS_AT };
  }
  return { mode: 'manual', guidance: `Re-check ${rule.metric} on the affected pages.` };
}

function locatorsFor(rule: Rule, urls: string[]): Locator[] {
  const locators: Locator[] = urls
    .slice(0, MAX_ASSERTION_URLS)
    .map((url) => ({ kind: 'url', url }));
  const [primary] = urls;
  if (!primary) return locators;
  const origin = originOf(primary);

  if (rule.id === 'crawl.robots.ai_blocked') locators.push({ kind: 'file', path: 'robots.txt' });
  if (rule.id.startsWith('discovery.llms_txt')) locators.push({ kind: 'file', path: 'llms.txt' });
  if (rule.id === 'crawl.sitemap.invalid') {
    locators.push({ kind: 'url', url: `${origin}/sitemap.xml` });
  }
  if (rule.id.startsWith('content.schema')) {
    locators.push({ kind: 'jsonld', url: primary, type: 'any' });
  }
  if (rule.id === 'crawl.meta.restrictive') {
    locators.push({ kind: 'selector', url: primary, css: 'meta[name="robots"]' });
  }
  return locators;
}

function build(params: {
  rule: Rule;
  target: string;
  discriminator?: string;
  severity: Finding['severity'];
  impactTier?: Finding['impactTier'];
  /** In place of the policy of the rule. */
  agentPolicy?: Finding['agentPolicy'];
  scope: Finding['scope'];
  problem: string;
  fixSummary: string;
  excerpt?: string;
  excerptField: string;
}): Finding {
  const fp = fingerprint(params.rule.id, params.target, params.discriminator);
  const urls = params.scope.urls;

  return {
    schemaVersion: FINDING_SCHEMA_VERSION,
    id: findingId(params.rule.id, fp),
    ruleId: params.rule.id,
    fingerprint: fp,
    metric: params.rule.metric,
    category: params.rule.category,
    severity: params.severity,
    ...(params.impactTier ? { impactTier: params.impactTier } : {}),
    determinism: params.rule.determinism,
    agentPolicy: params.agentPolicy ?? params.rule.agentPolicy,
    fixType: params.rule.fixType,
    scope: params.scope,
    locators: locatorsFor(params.rule, urls),
    evidence: {
      measured: {},
      excerpts: params.excerpt
        ? [
            {
              source: 'page',
              field: params.excerptField,
              text: sanitize(params.excerpt, MAX_EXCERPT_LENGTH),
            },
          ]
        : [],
    },
    problem: params.problem,
    fix: { summary: params.fixSummary, steps: [], codebaseHints: [] },
    verify: verifyFor(params.rule, urls, robotsBots(params.scope.level, params.excerpt ?? '')),
  };
}

/** Our own one-line statement of the problem, with nothing from the page in it. */
function ruleProblem(rule: Rule, scope: 'page' | 'site' | 'template', affected: number): string {
  const where =
    scope === 'page'
      ? 'on this page'
      : scope === 'template'
        ? `on ${affected} pages sharing a template`
        : `across the site (${affected} pages affected)`;
  return `${rule.metric} needs attention ${where}. The measured detail is in evidence.`;
}

export function projectChecklist(
  items: ChecklistItem[],
  page: { url: string; scope?: string },
): Finding[] {
  const target = normalizeTarget(page.url);

  return items.flatMap((item) => {
    const rule = ruleForChecklistItem(item);
    if (!rule) return [];

    return [
      build({
        rule,
        target,
        severity: item.severity,
        scope: {
          level: 'page',
          urls: [page.url],
          affectedPageCount: 1,
          confidence: 'exact',
        },
        problem: ruleProblem(rule, 'page', 1),
        fixSummary: sanitize(item.fix, 600),
        excerpt: item.problem || undefined,
        excerptField: 'checklistProblem',
      }),
    ];
  });
}

export function projectFixPlan(actions: FixPlanAction[], site: { origin: string }): Finding[] {
  return actions.flatMap((action) => {
    const rule = ruleForFixPlanAction(action);
    if (!rule) return [];

    // One rule can fire several times on a site (three schema types, eight
    // agent standards), so the action id separates them. Site checks that fire
    // once carry no discriminator, which keeps them stable if their id is
    // reworded.
    const generated = action.id.startsWith('check-schema-') || action.id.startsWith('check-agent-');
    const level: Finding['scope']['level'] =
      action.source === 'issue' || generated ? 'template' : 'site';

    return [
      build({
        rule,
        target: siteTarget(site.origin),
        discriminator: generated ? action.id : undefined,
        severity: action.severity,
        impactTier: action.impactTier,
        // An agent must not open a site to AI training without its owner.
        agentPolicy: action.id === AI_TRAINING_ACTION_ID ? 'propose' : undefined,
        scope: {
          level,
          urls: action.verifyUrls,
          affectedPageCount: action.affectedPageCount,
          confidence: action.confidence,
        },
        problem: ruleProblem(
          rule,
          level === 'site' ? 'site' : 'template',
          action.affectedPageCount,
        ),
        fixSummary: sanitize(action.fix, 600),
        excerpt: action.problem || undefined,
        excerptField: 'fixPlanProblem',
      }),
    ];
  });
}
