/**
 * Reads the AI usage preferences a robots.txt declares (Content-Signal, and
 * the IETF Content-Usage rule) and lints them. Group edges follow robotsEval
 * (RFC 9309, as Google reads it), so a signal is credited to the crawlers the
 * scan credits it to. Pure: callers fetch the file.
 * Spec: docs/superpowers/specs/2026-10-04-content-signals-design.md
 */
import { AI_BOTS } from '@shared/siteChecks';
import {
  SIGNAL_KEYS,
  type AiUsagePreferences,
  type PreferenceGroup,
  type PreferenceIssue,
  type SignalKey,
  type SignalLine,
  type Signals,
  type SignalValue,
} from '@shared/aiUsagePreferences';
import {
  isAllowed,
  parseRobots,
  parseRobotsLine,
  splitRobotsLines,
  type RobotsLine,
} from './robotsEval';

const BOT_TOKEN = /^[A-Za-z0-9._-]{1,64}$/;

/** Misspellings crawlers ignore. The fix pass renames them. */
export const MISSPELLED_SIGNAL_FIELDS: ReadonlySet<string> = new Set([
  'content-signals',
  'contentsignal',
  'contentsignals',
  'content_signal',
  'content-signals-policy',
]);

/** IETF aipref vocabulary names, mapped to the Content-Signal names. */
const IETF_KEYS: ReadonlyMap<string, SignalKey> = new Map([
  ['train-ai', 'ai-train'],
  ['search', 'search'],
  ['ai-use', 'ai-input'],
]);
const IETF_VALUES: ReadonlyMap<string, SignalValue> = new Map([
  ['y', 'yes'],
  ['n', 'no'],
]);

/** Crawlers that fetch a page to answer a question about it, not to train on it. */
const RETRIEVAL_BOTS = ['ChatGPT-User', 'OAI-SearchBot', 'PerplexityBot', 'Claude-User'];
const CLOUDFLARE_MARKER = /^#\s*BEGIN Cloudflare Managed content\s*$/im;
const ANCHORS: ReadonlySet<string> = new Set(['user-agent', 'allow', 'disallow']);
const SEVERITY_ORDER = { error: 0, warn: 1, info: 2 } as const;

export function isSignalField(field: string | null): boolean {
  return field === 'content-signal' || field === 'content-usage';
}

function isSignalKey(key: string): key is SignalKey {
  return (SIGNAL_KEYS as readonly string[]).includes(key);
}

interface ParsedValue {
  values: Signals;
  unknownKeys: string[];
  bad: boolean;
  ietfNames: boolean;
  path?: string;
}

/** `key=value` pairs, lower-cased; null for a part that is not one pair. */
function pairs(text: string): Array<{ key: string; value: string } | null> {
  return text
    .split(',')
    .filter((part) => part.trim() !== '')
    .map((part) => {
      const bits = part.split('=');
      if (bits.length !== 2 || bits[0].trim() === '') return null;
      return { key: bits[0].trim().toLowerCase(), value: bits[1].trim().toLowerCase() };
    });
}

function parseContentSignal(value: string): ParsedValue {
  const values: Signals = {};
  const unknownKeys: string[] = [];
  let bad = false;
  let ietfNames = false;
  for (const pair of pairs(value)) {
    if (pair === null) {
      bad = true;
    } else if (isSignalKey(pair.key)) {
      if (pair.value === 'yes' || pair.value === 'no') values[pair.key] = pair.value;
      else bad = true;
    } else if (pair.key === 'train-ai' || pair.key === 'ai-use') {
      ietfNames = true;
    } else {
      unknownKeys.push(pair.key);
    }
  }
  return { values, unknownKeys, bad, ietfNames };
}

function parseContentUsage(value: string): ParsedValue {
  const trimmed = value.trim();
  const space = trimmed.search(/\s/);
  const hasPath = trimmed.startsWith('/');
  const path = hasPath ? (space === -1 ? trimmed : trimmed.slice(0, space)) : undefined;
  const prefs = hasPath ? (space === -1 ? '' : trimmed.slice(space + 1)) : trimmed;
  const values: Signals = {};
  const unknownKeys: string[] = [];
  let bad = false;
  for (const pair of pairs(prefs)) {
    if (pair === null) {
      bad = true;
      continue;
    }
    const key = IETF_KEYS.get(pair.key);
    const val = IETF_VALUES.get(pair.value);
    if (!key) unknownKeys.push(pair.key);
    else if (!val) bad = true;
    else values[key] = val;
  }
  return { values, unknownKeys, bad, ietfNames: false, path };
}

interface Anchors {
  /** The nearest User-agent, Allow or Disallow field before each line. */
  prev: Array<string | null>;
  /** The same, after each line. */
  next: Array<string | null>;
  /** A blank line sits between the previous anchor and this line. */
  detached: boolean[];
}

/** One pass each way, so a file of many signal lines stays linear. */
function anchors(tokens: RobotsLine[], raws: string[]): Anchors {
  const n = tokens.length;
  const prev = new Array<string | null>(n).fill(null);
  const next = new Array<string | null>(n).fill(null);
  const detached = new Array<boolean>(n).fill(false);
  let last: string | null = null;
  let blank = false;
  for (let i = 0; i < n; i++) {
    prev[i] = last;
    detached[i] = blank;
    const f = tokens[i].field;
    if (f !== null && ANCHORS.has(f)) {
      last = f;
      blank = false;
    } else if (raws[i].trim() === '') {
      blank = true;
    }
  }
  let after: string | null = null;
  for (let i = n - 1; i >= 0; i--) {
    next[i] = after;
    const f = tokens[i].field;
    if (f !== null && ANCHORS.has(f)) after = f;
  }
  return { prev, next, detached };
}

function hasValues(signal: SignalLine): boolean {
  return Object.keys(signal.values).length > 0;
}

/** A line that applies to the whole site, not to one path prefix. */
function wholeSite(signal: SignalLine): boolean {
  return signal.path === undefined || signal.path === '/';
}

interface Draft {
  agents: string[];
  startLine: number;
  endLine: number;
  signals: SignalLine[];
  allows: number;
  blocksAll: boolean;
}

function readGroups(
  tokens: RobotsLine[],
  raws: string[],
): { drafts: Draft[]; issues: PreferenceIssue[] } {
  const { prev, next, detached } = anchors(tokens, raws);
  const drafts: Draft[] = [];
  const issues: PreferenceIssue[] = [];
  let current: Draft | null = null;
  let lastWasAgent = false;

  for (let i = 0; i < tokens.length; i++) {
    const line = i + 1;
    const { field, value } = tokens[i];
    if (field === null) continue;
    if (field === 'user-agent') {
      if (!lastWasAgent || current === null) {
        current = {
          agents: [],
          startLine: line,
          endLine: line,
          signals: [],
          allows: 0,
          blocksAll: false,
        };
        drafts.push(current);
      }
      current.agents.push(value.toLowerCase());
      current.endLine = line;
      lastWasAgent = true;
      continue;
    }
    if (field === 'allow' || field === 'disallow') {
      lastWasAgent = false;
      if (current === null) continue;
      current.endLine = line;
      if (field === 'allow' && value !== '') current.allows += 1;
      if (field === 'disallow' && (value === '/' || value === '/*')) current.blocksAll = true;
      continue;
    }
    if (MISSPELLED_SIGNAL_FIELDS.has(field)) {
      issues.push({ code: 'bad_field_name', severity: 'error', line });
      continue;
    }
    if (field !== 'content-signal' && field !== 'content-usage') continue;

    const parsed =
      field === 'content-signal' ? parseContentSignal(value) : parseContentUsage(value);
    if (parsed.bad) issues.push({ code: 'bad_value', severity: 'error', line });
    if (parsed.ietfNames) {
      issues.push({ code: 'ietf_name_in_content_signal', severity: 'warn', line });
    }
    if (parsed.unknownKeys.length > 0) issues.push({ code: 'unknown_key', severity: 'info', line });
    if (current === null) {
      issues.push({ code: 'outside_group', severity: 'error', line });
      continue;
    }
    if (prev[i] === 'user-agent' && next[i] === 'user-agent') {
      issues.push({ code: 'between_agents', severity: 'error', line });
    }
    current.signals.push({
      line,
      syntax: field,
      ...(parsed.path !== undefined ? { path: parsed.path } : {}),
      ...(detached[i] ? { detached: true } : {}),
      values: parsed.values,
      unknownKeys: parsed.unknownKeys,
    });
  }
  return { drafts, issues };
}

function groupsFor(groups: readonly PreferenceGroup[], agent: string): PreferenceGroup[] {
  const key = agent.toLowerCase();
  const own = groups.filter((g) => g.agents.includes(key));
  return own.length > 0 ? own : groups.filter((g) => g.agents.includes('*'));
}

/** The preferences a crawler obeys: its own groups if it has any, else `*`. First value wins. */
export function effectiveSignal(prefs: Pick<AiUsagePreferences, 'groups'>, bot: string): Signals {
  const merged: Signals = {};
  for (const group of groupsFor(prefs.groups, bot)) {
    for (const signal of group.signals.filter(wholeSite)) {
      for (const key of SIGNAL_KEYS) {
        const value = signal.values[key];
        if (value !== undefined && merged[key] === undefined) merged[key] = value;
      }
    }
  }
  return merged;
}

function conflicts(groups: readonly PreferenceGroup[]): PreferenceIssue[] {
  // Agents that appear in the same groups obey the same lines, so each
  // distinct set of groups is checked once.
  const groupsByAgent = new Map<string, number[]>();
  groups.forEach((group, index) => {
    for (const agent of group.agents) {
      const list = groupsByAgent.get(agent);
      if (!list) groupsByAgent.set(agent, [index]);
      else if (list[list.length - 1] !== index) list.push(index);
    }
  });
  const checked = new Set<string>();
  const lines = new Set<number>();
  for (const indexes of groupsByAgent.values()) {
    const key = indexes.join(',');
    if (checked.has(key)) continue;
    checked.add(key);
    const seen: Signals = {};
    const signals = indexes
      .flatMap((index) => groups[index].signals)
      .filter(wholeSite)
      .sort((a, b) => a.line - b.line);
    for (const signal of signals) {
      for (const k of SIGNAL_KEYS) {
        const value = signal.values[k];
        if (value === undefined) continue;
        if (seen[k] === undefined) seen[k] = value;
        else if (seen[k] !== value) lines.add(signal.line);
      }
    }
  }
  return [...lines]
    .sort((a, b) => a - b)
    .map((line) => ({ code: 'conflict', severity: 'error', line }));
}

function declares(group: PreferenceGroup): boolean {
  return group.signals.some((s) => wholeSite(s) && hasValues(s));
}

function groupTraps(groups: readonly PreferenceGroup[]): PreferenceIssue[] {
  if (!groups.some((g) => g.agents.includes('*') && declares(g))) return [];
  const trapped = AI_BOTS.filter((bot) => {
    const own = groups.filter((g) => g.agents.includes(bot.toLowerCase()));
    if (own.length === 0 || own.every((g) => g.fullyDisallowed)) return false;
    return !own.some(declares);
  }).filter((bot) => BOT_TOKEN.test(bot));
  return trapped.length > 0 ? [{ code: 'group_trap', severity: 'warn', bots: trapped }] : [];
}

/**
 * A signal line set apart from its group's rules by a blank line reads as
 * meant for every crawler, but RFC 9309 gives it to that group only
 * (www.cloudflare.com, 2026-10). Warn when no `*` group says the same.
 */
function starMissing(groups: readonly PreferenceGroup[]): PreferenceIssue[] {
  const stars = groups.filter((g) => g.agents.includes('*'));
  if (stars.some(declares)) return [];
  if (stars.length > 0 && stars.every((g) => g.fullyDisallowed)) return [];
  for (const group of groups) {
    if (group.agents.includes('*') || group.fullyDisallowed) continue;
    const signal = group.signals.find((s) => s.detached && wholeSite(s) && hasValues(s));
    if (!signal) continue;
    const bots = group.agents.filter((a) => BOT_TOKEN.test(a));
    return [{ code: 'star_missing', severity: 'warn', line: signal.line, bots }];
  }
  return [];
}

function inputVsBlock(groups: PreferenceGroup[], robotsTxt: string): PreferenceIssue[] {
  if (effectiveSignal({ groups }, '*')['ai-input'] !== 'yes') return [];
  const rules = parseRobots(robotsTxt);
  const blocked = RETRIEVAL_BOTS.filter((bot) => !isAllowed(rules, bot, '/'));
  return blocked.length > 0 ? [{ code: 'input_vs_block', severity: 'warn', bots: blocked }] : [];
}

function sortIssues(issues: readonly PreferenceIssue[]): PreferenceIssue[] {
  return [...issues].sort(
    (a, b) =>
      SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity] || (a.line ?? 0) - (b.line ?? 0),
  );
}

export function analyzeAiUsagePreferences(robotsTxt: string): AiUsagePreferences {
  const raws = splitRobotsLines(robotsTxt);
  const tokens = raws.map(parseRobotsLine);
  const { drafts, issues } = readGroups(tokens, raws);
  const groups: PreferenceGroup[] = drafts.map((d) => ({
    agents: d.agents,
    startLine: d.startLine,
    endLine: d.endLine,
    signals: d.signals,
    fullyDisallowed: d.blocksAll && d.allows === 0,
  }));
  const detected = groups.some((g) => g.signals.some(hasValues));
  const cloudflareManaged = CLOUDFLARE_MARKER.test(robotsTxt);
  const missing: PreferenceIssue[] = detected ? [] : [{ code: 'missing', severity: 'warn' }];
  const cloudflare: PreferenceIssue[] = cloudflareManaged
    ? [{ code: 'cloudflare_managed', severity: 'info' }]
    : [];
  return {
    detected,
    groups,
    cloudflareManaged,
    issues: sortIssues([
      ...issues,
      ...missing,
      ...conflicts(groups),
      ...groupTraps(groups),
      ...starMissing(groups),
      ...inputVsBlock(groups, robotsTxt),
      ...cloudflare,
    ]),
  };
}

const STORED_ITEMS = 20;
const STORED_NAMES = 20;
const STORED_KEYS = 10;
const STORED_BOTS = 10;
const STORED_CHARS = 64;

/**
 * The result as every page report stores it. Agents, keys and paths are text
 * from the scanned site, so a hostile robots.txt could otherwise bloat each
 * report. `botTotal` keeps the real count for "and N more".
 */
export function compactForStorage(prefs: AiUsagePreferences): AiUsagePreferences {
  return {
    ...prefs,
    groups: prefs.groups.slice(0, STORED_ITEMS).map((group) => ({
      ...group,
      agents: group.agents.slice(0, STORED_NAMES).map((a) => a.slice(0, STORED_CHARS)),
      signals: group.signals.slice(0, STORED_ITEMS).map((signal) => ({
        ...signal,
        ...(signal.path !== undefined ? { path: signal.path.slice(0, STORED_CHARS) } : {}),
        unknownKeys: signal.unknownKeys.slice(0, STORED_KEYS).map((k) => k.slice(0, STORED_CHARS)),
      })),
    })),
    issues: prefs.issues
      .slice(0, STORED_ITEMS)
      .map((issue) =>
        issue.bots && issue.bots.length > STORED_BOTS
          ? { ...issue, bots: issue.bots.slice(0, STORED_BOTS), botTotal: issue.bots.length }
          : issue,
      ),
  };
}
