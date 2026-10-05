/**
 * AI usage preferences (Content Signals) declared in robots.txt: the shapes
 * the scan stores, and the advice the checklist, fix plan and report show.
 * Pure, so the browser bundle can import it. The parser is
 * server/services/siteChecks/aiUsagePreferences.ts.
 * Spec: docs/superpowers/specs/2026-10-04-content-signals-design.md
 */

export const SIGNAL_KEYS = ['search', 'ai-input', 'ai-train'] as const;
export type SignalKey = (typeof SIGNAL_KEYS)[number];
export type SignalValue = 'yes' | 'no';
export type Signals = Partial<Record<SignalKey, SignalValue>>;

/** What a generated fix declares: findable and citable, not used for training. */
export const DEFAULT_CONTENT_SIGNAL = 'search=yes, ai-input=yes, ai-train=no';
export const DEFAULT_CONTENT_SIGNAL_LINE = `Content-Signal: ${DEFAULT_CONTENT_SIGNAL}`;

export const AI_USAGE_METRIC = 'AI Usage Preferences';
export const AI_USAGE_PROBLEMS_METRIC = 'Content Signal Problems';

export type IssueCode =
  | 'missing'
  | 'between_agents'
  | 'outside_group'
  | 'bad_field_name'
  | 'bad_value'
  | 'conflict'
  | 'ietf_name_in_content_signal'
  | 'group_trap'
  | 'input_vs_block'
  | 'star_missing'
  | 'unknown_key'
  | 'cloudflare_managed';

export interface PreferenceIssue {
  code: IssueCode;
  severity: 'error' | 'warn' | 'info';
  /** 1-based line in robots.txt. */
  line?: number;
  bots?: string[];
  /** How many bots there were before storage cut `bots` down. */
  botTotal?: number;
}

export interface SignalLine {
  line: number;
  syntax: 'content-signal' | 'content-usage';
  /** Content-Usage path prefix, when the line has one. */
  path?: string;
  values: Signals;
  unknownKeys: string[];
  /** A blank line separates this line from its group's rules. */
  detached?: boolean;
}

export interface PreferenceGroup {
  /** Lower-case, as robotsEval stores them. */
  agents: string[];
  startLine: number;
  /** The group's last User-agent, Allow or Disallow line. */
  endLine: number;
  signals: SignalLine[];
  /** `Disallow: /` and no Allow rule. */
  fullyDisallowed: boolean;
}

export interface AiUsagePreferences {
  detected: boolean;
  groups: PreferenceGroup[];
  cloudflareManaged: boolean;
  /** Errors first, then warnings, then information; by line within each. */
  issues: PreferenceIssue[];
}

export type AdviceSeverity = 'high' | 'medium' | 'low';

export interface PreferenceAdvice {
  severity: AdviceSeverity;
  problem: string;
  fix: string;
}

const BOT_NAME = /^[A-Za-z0-9._-]{1,64}$/;
const MAX_COMBINED = 5;
const RANK: Record<AdviceSeverity, number> = { high: 3, medium: 2, low: 1 };
const ISSUE_CODES: ReadonlySet<string> = new Set<IssueCode>([
  'missing',
  'between_agents',
  'outside_group',
  'bad_field_name',
  'bad_value',
  'conflict',
  'ietf_name_in_content_signal',
  'group_trap',
  'input_vs_block',
  'star_missing',
  'unknown_key',
  'cloudflare_managed',
]);

const MAX_NAMED_BOTS = 5;

function botNames(issue: PreferenceIssue): string {
  const names = (Array.isArray(issue.bots) ? issue.bots : []).filter(
    (b): b is string => typeof b === 'string' && BOT_NAME.test(b),
  );
  if (names.length === 0) return 'AI crawlers';
  const shown = names.slice(0, MAX_NAMED_BOTS);
  const rest = Math.max(issue.botTotal ?? 0, names.length) - shown.length;
  return rest > 0 ? `${shown.join(', ')} and ${rest} more` : shown.join(', ');
}

function at(issue: PreferenceIssue): string {
  return typeof issue.line === 'number'
    ? `Line ${issue.line} of robots.txt`
    : 'A line in robots.txt';
}

/** The advice for one issue, or null for issues that need no action. */
export function adviceFor(issue: PreferenceIssue): PreferenceAdvice | null {
  switch (issue.code) {
    case 'missing':
      return {
        severity: 'low',
        problem: 'robots.txt does not say how AI systems can use your content.',
        fix: `Add "${DEFAULT_CONTENT_SIGNAL_LINE}" under "User-agent: *" in robots.txt. Add the same line to each AI crawler that has its own group.`,
      };
    case 'between_agents':
      return {
        severity: 'high',
        problem: `${at(issue)} puts a Content-Signal line between two User-agent lines. Crawlers disagree about which rules apply to these agents.`,
        fix: 'Move the line below the last Allow or Disallow rule of its group.',
      };
    case 'outside_group':
      return {
        severity: 'high',
        problem: `${at(issue)} has a Content-Signal line before the first User-agent line. Crawlers ignore it.`,
        fix: 'Move the line under "User-agent: *".',
      };
    case 'bad_field_name':
      return {
        severity: 'medium',
        problem: `${at(issue)} has a misspelled Content-Signal field name. Crawlers ignore the line.`,
        fix: 'Write the field name as Content-Signal, in the singular.',
      };
    case 'bad_value':
      return {
        severity: 'medium',
        problem: `${at(issue)} has a Content-Signal value that is not yes or no.`,
        fix: `Use only yes or no, for example "${DEFAULT_CONTENT_SIGNAL_LINE}".`,
      };
    case 'conflict':
      return {
        severity: 'medium',
        problem: `${at(issue)} gives a preference a different value than an earlier line for the same crawlers.`,
        fix: 'Keep one value for each preference in each User-agent group.',
      };
    case 'ietf_name_in_content_signal':
      return {
        severity: 'low',
        problem: `${at(issue)} uses the IETF names train-ai or ai-use in a Content-Signal line. Content-Signal readers expect ai-train and ai-input.`,
        fix: 'Write ai-train and ai-input in Content-Signal lines.',
      };
    case 'group_trap':
      return {
        severity: 'low',
        problem: `These AI crawlers have their own groups, so they do not read the Content-Signal line under "User-agent: *": ${botNames(issue)}.`,
        fix: `Copy your Content-Signal line into the group of each of these crawlers: ${botNames(issue)}.`,
      };
    case 'input_vs_block':
      return {
        severity: 'low',
        problem: `Your Content-Signal allows ai-input, but robots.txt blocks crawlers that fetch pages for AI answers: ${botNames(issue)}.`,
        fix: 'Allow these crawlers in robots.txt, or set ai-input=no so that the two rules agree.',
      };
    case 'star_missing':
      return {
        severity: 'low',
        problem: `${at(issue)} declares a Content-Signal only for these crawlers: ${botNames(issue)}. Crawlers that read the "User-agent: *" group get no preference.`,
        fix: 'Add the same Content-Signal line under "User-agent: *". A line after a blank line still belongs to the group above it.',
      };
    default:
      return null;
  }
}

/** Advice for every issue except `missing`, in issue order. */
export function problemAdvice(issues: readonly PreferenceIssue[]): PreferenceAdvice[] {
  return issues
    .filter((i) => i.code !== 'missing')
    .map(adviceFor)
    .filter((a): a is PreferenceAdvice => a !== null);
}

/** All problems as one entry, so a page or a site has one finding for them. */
export function combinedProblems(issues: readonly PreferenceIssue[]): PreferenceAdvice | null {
  const advice = problemAdvice(issues);
  if (advice.length === 0) return null;
  const shown = advice.slice(0, MAX_COMBINED);
  const rest = advice.length - shown.length;
  const severity = advice.reduce<AdviceSeverity>(
    (top, a) => (RANK[a.severity] > RANK[top] ? a.severity : top),
    'low',
  );
  const more =
    rest > 0 ? [`There ${rest === 1 ? 'is 1 more problem' : `are ${rest} more problems`}.`] : [];
  return {
    severity,
    problem: [...shown.map((a) => a.problem), ...more].join(' '),
    fix: [...new Set(shown.map((a) => a.fix))].join(' '),
  };
}

function field(value: unknown, key: string): unknown {
  return value !== null && typeof value === 'object'
    ? (value as Record<string, unknown>)[key]
    : undefined;
}

const SEVERITIES: ReadonlySet<string> = new Set(['error', 'warn', 'info']);

/**
 * The issues a stored detector result carries. Stored JSON is not trusted:
 * malformed issues are dropped and malformed fields are left out.
 */
export function issuesFromDetails(details: unknown): PreferenceIssue[] {
  const raw = field(details, 'issues');
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((item): PreferenceIssue[] => {
    const code = field(item, 'code');
    const severity = field(item, 'severity');
    if (typeof code !== 'string' || !ISSUE_CODES.has(code)) return [];
    if (typeof severity !== 'string' || !SEVERITIES.has(severity)) return [];
    const line = field(item, 'line');
    const bots = field(item, 'bots');
    const botTotal = field(item, 'botTotal');
    return [
      {
        code: code as IssueCode,
        severity: severity as PreferenceIssue['severity'],
        ...(typeof line === 'number' && Number.isInteger(line) && line > 0 ? { line } : {}),
        ...(Array.isArray(bots)
          ? { bots: bots.filter((b): b is string => typeof b === 'string') }
          : {}),
        ...(typeof botTotal === 'number' && Number.isInteger(botTotal) ? { botTotal } : {}),
      },
    ];
  });
}

/** Checklist entries for a page report: one for a missing preference, one for all problems. */
export function aiUsageChecklistEntries(
  deterministicData: unknown,
): Array<PreferenceAdvice & { metric: string }> {
  const result = field(field(deterministicData, 'agent_readiness_analysis'), 'aiUsagePreferences');
  const issues = issuesFromDetails(field(result, 'details'));
  const missing = issues.find((i) => i.code === 'missing');
  const missingAdvice = missing ? adviceFor(missing) : null;
  const problems = combinedProblems(issues);
  return [
    ...(missingAdvice ? [{ metric: AI_USAGE_METRIC, ...missingAdvice }] : []),
    ...(problems ? [{ metric: AI_USAGE_PROBLEMS_METRIC, ...problems }] : []),
  ];
}
