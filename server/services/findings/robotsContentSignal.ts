/**
 * Declares AI usage preferences (Content-Signal) in a robots.txt the unblock
 * pass already produced, and repairs broken signal lines. It never changes
 * what a crawler may read: the result is checked with robotsEval and
 * robots-parser, and discarded on any difference.
 */
import robotsParser from 'robots-parser';
import { SIGNAL_KEYS, type AiUsagePreferences } from '@shared/aiUsagePreferences';
import { AI_BOTS } from '@shared/siteChecks';
import {
  RobotsLimitError,
  checkBudget,
  isAllowed,
  parseRobots,
  parseRobotsLine,
  splitRobotsLines,
} from '../siteChecks/robotsEval';
import {
  MISSPELLED_SIGNAL_FIELDS,
  analyzeAiUsagePreferences,
} from '../siteChecks/aiUsagePreferences';

export interface ContentSignalPass {
  text: string;
  /** Groups that got a new Content-Signal line. */
  added: number;
  /** Broken lines renamed, cleaned or moved. */
  repaired: number;
  notes: string[];
  /** Safe to show anyone: never contains text read from the site. */
  summary: string[];
  needsHumanInput: boolean;
}

export const CLOUDFLARE_NOTE =
  'Cloudflare adds its own robots.txt block with a Content-Signal line. Change the signals in the Cloudflare dashboard, in the managed robots.txt setting.';
const CLOUDFLARE_SUMMARY =
  'Cloudflare manages your AI usage preferences. Change them in the Cloudflare dashboard';
const CONFLICT_NOTE =
  'robots.txt gives different values for the same AI usage preference to the same crawlers. Choose one value.';
const OWNER_NOTE = 'Used the values your robots.txt already declares, not our default.';
const UNSAFE_SUMMARY =
  'Could not add AI usage preferences without changing crawler access. Add them yourself';

/** `GenReadyCheck` stands in for every crawler that only reads `User-agent: *`. */
const NON_AI_CRAWLERS = ['Googlebot', 'Bingbot', 'GenReadyCheck'];
const MAX_CHECK_PATHS = 50;
const MAX_CHECK_AGENTS = 60;
/** Past these sizes the access check would cost seconds of CPU on one request. */
const MAX_PASS_LINES = 5000;
const MAX_PASS_RULES = 1000;
/**
 * Limits for the access check of one file, which cannot give other work a
 * turn. robots-parser counts no steps, so it has a limit for one question
 * (characters of wildcard rules times characters of the path) and a time.
 */
const MAX_ACCESS_STEPS = 50_000_000;
const MAX_ACCESS_MS = 1_500;
const TOO_LARGE_SUMMARY =
  'robots.txt is too large to change safely. Add AI usage preferences yourself';
const CHECK_ORIGIN = 'https://robots.check';

interface Step {
  text: string;
  count: number;
}

function plural(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`;
}

/** 0-based indexes of the lines that carry one of these issue codes. */
function issueLines(prefs: AiUsagePreferences, codes: readonly string[]): Set<number> {
  return new Set(
    prefs.issues
      .filter((i) => codes.includes(i.code) && typeof i.line === 'number')
      .map((i) => (i.line as number) - 1),
  );
}

function renameFields(text: string): Step {
  let count = 0;
  const lines = splitRobotsLines(text).map((raw) => {
    if (!MISSPELLED_SIGNAL_FIELDS.has(parseRobotsLine(raw).field ?? '')) return raw;
    count += 1;
    return raw.replace(/^(\s*)[^:]+:/, '$1Content-Signal:');
  });
  return { text: lines.join('\n'), count };
}

/** Keeps known keys with yes or no, and every other key=value pair. */
function cleanSignalValue(value: string): string {
  return value
    .split(',')
    .map((part) => part.split('=').map((s) => s.trim()))
    .filter((bits) => bits.length === 2 && bits[0] !== '')
    .filter(([key, val]) => {
      if (!(SIGNAL_KEYS as readonly string[]).includes(key.toLowerCase())) return true;
      const v = val.toLowerCase();
      return v === 'yes' || v === 'no';
    })
    .map(([key, val]) => `${key}=${val}`)
    .join(', ');
}

function cleanValues(text: string): Step {
  const bad = issueLines(analyzeAiUsagePreferences(text), ['bad_value']);
  if (bad.size === 0) return { text, count: 0 };
  let count = 0;
  const out = splitRobotsLines(text).flatMap((raw, i) => {
    const { field, value } = parseRobotsLine(raw);
    if (!bad.has(i) || field !== 'content-signal') return [raw];
    count += 1;
    const cleaned = cleanSignalValue(value);
    return cleaned === '' ? [] : [`Content-Signal: ${cleaned}`];
  });
  return { text: out.join('\n'), count };
}

/**
 * Appends a `User-agent: *` group with these signal lines. Used only when the
 * file has no `*` group. If the last group has no rules yet, it is closed
 * with an empty `Disallow:` first: without a rule, Google reads the new
 * `User-agent: *` as part of that group. An empty Disallow blocks nothing in
 * either parser, and robots-parser ends a group at any record, so both read
 * the same groups. Inserting the group earlier is worse: robots-parser does
 * not read every spelling Google accepts (`useragent:`), so the new group
 * could take over rules Google gives to someone else.
 */
function withStarGroup(lines: readonly string[], signalLines: readonly string[]): string[] {
  const body = [...lines];
  while (body.length > 0 && body[body.length - 1].trim() === '') body.pop();
  let lastAnchor: string | null = null;
  for (let i = body.length - 1; i >= 0 && lastAnchor === null; i--) {
    const field = parseRobotsLine(body[i]).field;
    if (field === 'user-agent' || field === 'allow' || field === 'disallow') lastAnchor = field;
  }
  const closer = lastAnchor === 'user-agent' ? ['Disallow:'] : [];
  return [
    ...body,
    ...closer,
    ...(body.length > 0 ? [''] : []),
    'User-agent: *',
    ...signalLines,
    '',
  ];
}

/** Moves lines between User-agent lines, or before any group, to the end of a group. */
function moveMisplaced(text: string): Step {
  const prefs = analyzeAiUsagePreferences(text);
  const between = issueLines(prefs, ['between_agents']);
  const outside = issueLines(prefs, ['outside_group']);
  if (between.size === 0 && outside.size === 0) return { text, count: 0 };

  const lines = splitRobotsLines(text);
  const insertAfter = new Map<number, string[]>();
  const queue = (index: number, raw: string): void => {
    insertAfter.set(index, [...(insertAfter.get(index) ?? []), raw]);
  };
  const star = prefs.groups.find((g) => g.agents.includes('*'));
  const appended: string[] = [];

  for (const i of between) {
    const group = prefs.groups.find((g) => g.startLine <= i + 1 && i + 1 <= g.endLine);
    if (group) queue(group.endLine - 1, lines[i]);
  }
  for (const i of outside) {
    if (star) queue(star.endLine - 1, lines[i]);
    else appended.push(lines[i]);
  }

  const moving = new Set([...between, ...outside]);
  const kept = lines.flatMap((raw, i) => [
    ...(moving.has(i) ? [] : [raw]),
    ...(insertAfter.get(i) ?? []),
  ]);
  const result = appended.length > 0 ? withStarGroup(kept, appended) : kept;
  return { text: result.join('\n'), count: moving.size };
}

/**
 * The preferences the owner declared for the whole site, when they agree: a
 * line in a `*` group, or a line set apart from its group's rules by a blank
 * line (the www.cloudflare.com shape). One crawler's own line is not a
 * site-wide choice, so it never decides what other crawlers get.
 */
function ownerSignal(prefs: AiUsagePreferences): string | null {
  const declared = new Set(
    prefs.groups
      .filter((g) => !g.fullyDisallowed)
      .flatMap((g) => g.signals.filter((s) => g.agents.includes('*') || s.detached === true))
      .filter((s) => (s.path === undefined || s.path === '/') && Object.keys(s.values).length > 0)
      .map((s) =>
        SIGNAL_KEYS.filter((k) => s.values[k] !== undefined)
          .map((k) => `${k}=${s.values[k]}`)
          .join(', '),
      ),
  );
  return declared.size === 1 ? [...declared][0] : null;
}

/**
 * AI crawlers that often get a group of their own. A crawler with its own group
 * ignores the `*` group, so a group named for one of these needs its own signal
 * line. This list is wider than AI_BOTS on purpose: AI_BOTS drives the access
 * checks and scoring, and changing it would change scores.
 */
const OTHER_AI_CRAWLERS = [
  'Claude-User',
  'Claude-SearchBot',
  'Perplexity-User',
  'Applebot-Extended',
  'Bytespider',
  'Meta-ExternalAgent',
  'Amazonbot',
  'cohere-ai',
  'Diffbot',
  'DuckAssistBot',
  'MistralAI-User',
] as const;

function addMissing(text: string, bots: readonly string[], signal: string): Step {
  const prefs = analyzeAiUsagePreferences(text);
  const botSet = new Set([...bots, ...AI_BOTS, ...OTHER_AI_CRAWLERS].map((b) => b.toLowerCase()));
  const targets = prefs.groups.filter(
    (g) =>
      (g.agents.includes('*') || g.agents.some((a) => botSet.has(a))) &&
      !g.fullyDisallowed &&
      !g.signals.some((s) => Object.keys(s.values).length > 0),
  );
  const after = new Set(targets.map((g) => g.endLine - 1));
  const lines = splitRobotsLines(text).flatMap((raw, i) =>
    after.has(i) ? [raw, `Content-Signal: ${signal}`] : [raw],
  );
  if (prefs.groups.some((g) => g.agents.includes('*'))) {
    return { text: lines.join('\n'), count: targets.length };
  }
  return {
    text: withStarGroup(lines, [`Content-Signal: ${signal}`]).join('\n'),
    count: targets.length + 1,
  };
}

/** robots-parser upper-cases percent-escapes and robotsEval does not, so check both spellings. */
function spellings(path: string): string[] {
  return [
    path,
    path.replace(/%[0-9a-f]{2}/gi, (m) => m.toUpperCase()),
    path.replace(/%[0-9a-f]{2}/gi, (m) => m.toLowerCase()),
  ];
}

function checkPaths(text: string, pagePath?: string | null): string[] {
  const paths = new Set<string>(['/', ...(pagePath ? spellings(pagePath) : [])]);
  for (const raw of splitRobotsLines(text)) {
    if (paths.size >= MAX_CHECK_PATHS) break;
    const { field, value } = parseRobotsLine(raw);
    if ((field === 'allow' || field === 'disallow') && value.startsWith('/')) {
      for (const p of spellings(value.replace(/[*$].*$/, '') || '/')) paths.add(p);
    }
  }
  return [...paths].slice(0, MAX_CHECK_PATHS);
}

/** Every crawler the file names, as written and without a `/version` suffix. */
function namedAgents(text: string): string[] {
  const names = new Set<string>();
  for (const raw of splitRobotsLines(text)) {
    if (names.size >= MAX_CHECK_AGENTS) break;
    const { field, value } = parseRobotsLine(raw);
    if (field !== 'user-agent' || value === '*' || value === '') continue;
    names.add(value);
    names.add(value.split('/')[0]);
  }
  return [...names];
}

/** The form robots-parser reads, which can be longer. */
function encodedLength(text: string): number {
  try {
    return encodeURI(text).length;
  } catch {
    return text.length;
  }
}

/** Characters of all rules from their first wildcard on. */
function wildcardChars(text: string): number {
  return splitRobotsLines(text)
    .map(parseRobotsLine)
    .filter(({ field, value }) => (field === 'allow' || field === 'disallow') && /\*/.test(value))
    .reduce((sum, { value }) => sum + encodedLength(value.slice(value.indexOf('*'))), 0);
}

/**
 * Google's reading (robotsEval) must not change for any crawler. robots-parser
 * may only change toward Google's reading: moving a misplaced line does that.
 * Throws RobotsLimitError when the rules take too long to check.
 */
export function sameAccess(
  before: string,
  after: string,
  agents: readonly string[],
  pagePath?: string | null,
): boolean {
  const evalBefore = parseRobots(before);
  const evalAfter = parseRobots(after);
  const rpBefore = robotsParser(`${CHECK_ORIGIN}/robots.txt`, before);
  const rpAfter = robotsParser(`${CHECK_ORIGIN}/robots.txt`, after);
  const budget = checkBudget(MAX_ACCESS_STEPS);
  const wildcards = wildcardChars(before);
  const endsAt = performance.now() + MAX_ACCESS_MS;
  for (const path of checkPaths(before, pagePath)) {
    const url = `${CHECK_ORIGIN}${path}`;
    if (wildcards * encodedLength(path) > MAX_ACCESS_STEPS) throw new RobotsLimitError();
    for (const agent of agents) {
      if (performance.now() > endsAt) throw new RobotsLimitError();
      const google = isAllowed(evalBefore, agent, path, budget);
      if (isAllowed(evalAfter, agent, path, budget) !== google) return false;
      const was = rpBefore.isAllowed(url, agent) !== false;
      const now = rpAfter.isAllowed(url, agent) !== false;
      if (now !== was && now !== google) return false;
    }
  }
  return true;
}

function conflictNotes(prefs: AiUsagePreferences): string[] {
  return prefs.issues.some((i) => i.code === 'conflict') ? [CONFLICT_NOTE] : [];
}

function tooLarge(text: string, signal: string): ContentSignalPass {
  return {
    text,
    added: 0,
    repaired: 0,
    notes: [`${TOO_LARGE_SUMMARY}: Content-Signal: ${signal}.`],
    summary: [TOO_LARGE_SUMMARY],
    needsHumanInput: true,
  };
}

export function applyContentSignal(
  text: string,
  bots: readonly string[],
  signal: string,
  pagePath?: string | null,
): ContentSignalPass {
  try {
    return addContentSignal(text, bots, signal, pagePath);
  } catch (error) {
    if (error instanceof RobotsLimitError) return tooLarge(text, signal);
    throw error;
  }
}

function addContentSignal(
  text: string,
  bots: readonly string[],
  signal: string,
  pagePath?: string | null,
): ContentSignalPass {
  const lines = splitRobotsLines(text);
  const rules = lines.filter((raw) => {
    const field = parseRobotsLine(raw).field;
    return field === 'allow' || field === 'disallow';
  }).length;
  if (lines.length > MAX_PASS_LINES || rules > MAX_PASS_RULES) {
    return tooLarge(text, signal);
  }

  const before = analyzeAiUsagePreferences(text);
  if (before.cloudflareManaged) {
    return {
      text,
      added: 0,
      repaired: 0,
      notes: [CLOUDFLARE_NOTE],
      summary: [CLOUDFLARE_SUMMARY],
      needsHumanInput: true,
    };
  }

  const renamed = renameFields(text);
  const cleaned = cleanValues(renamed.text);
  const moved = moveMisplaced(cleaned.text);
  const owner = ownerSignal(analyzeAiUsagePreferences(moved.text));
  const added = addMissing(moved.text, bots, owner ?? signal);
  const repaired = renamed.count + cleaned.count + moved.count;

  if (repaired === 0 && added.count === 0) {
    const notes = conflictNotes(before);
    return { text, added: 0, repaired: 0, notes, summary: [], needsHumanInput: notes.length > 0 };
  }
  const agents = [
    ...new Set([...bots, ...AI_BOTS, ...NON_AI_CRAWLERS, ...namedAgents(text)]),
  ].slice(0, MAX_CHECK_AGENTS * 2);
  if (!sameAccess(text, added.text, agents, pagePath)) {
    return {
      text,
      added: 0,
      repaired: 0,
      notes: [`${UNSAFE_SUMMARY}: Content-Signal: ${signal}.`],
      summary: [UNSAFE_SUMMARY],
      needsHumanInput: true,
    };
  }

  const leftover = conflictNotes(analyzeAiUsagePreferences(added.text));
  const addedGroups = plural(added.count, 'group', 'groups');
  const fixedLines = plural(repaired, 'broken Content-Signal line', 'broken Content-Signal lines');
  return {
    text: added.text,
    added: added.count,
    repaired,
    notes: [
      ...(added.count > 0
        ? [`Added AI usage preferences (Content-Signal: ${owner ?? signal}) to ${addedGroups}.`]
        : []),
      ...(added.count > 0 && owner !== null ? [OWNER_NOTE] : []),
      ...(repaired > 0 ? [`Fixed ${fixedLines}.`] : []),
      ...leftover,
    ],
    summary: [
      ...(added.count > 0 ? [`Adds AI usage preferences (Content-Signal) to ${addedGroups}`] : []),
      ...(repaired > 0 ? [`Fixes ${fixedLines}`] : []),
    ],
    needsHumanInput: leftover.length > 0,
  };
}
