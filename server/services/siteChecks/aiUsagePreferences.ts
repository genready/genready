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
import { isAllowed, parseRobots, parseRobotsLine, type RobotsLine } from './robotsEval';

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

function nearestAnchor(tokens: RobotsLine[], from: number, step: 1 | -1): string | null {
  for (let j = from + step; j >= 0 && j < tokens.length; j += step) {
    const f = tokens[j].field;
    if (f !== null && ANCHORS.has(f)) return f;
  }
  return null;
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

function readGroups(tokens: RobotsLine[]): { drafts: Draft[]; issues: PreferenceIssue[] } {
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
    if (
      nearestAnchor(tokens, i, -1) === 'user-agent' &&
      nearestAnchor(tokens, i, 1) === 'user-agent'
    ) {
      issues.push({ code: 'between_agents', severity: 'error', line });
    }
    current.signals.push({
      line,
      syntax: field,
      ...(parsed.path !== undefined ? { path: parsed.path } : {}),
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
  const lines = new Set<number>();
  for (const agent of new Set(groups.flatMap((g) => g.agents))) {
    const seen: Signals = {};
    const signals = groups
      .filter((g) => g.agents.includes(agent))
      .flatMap((g) => g.signals)
      .filter(wholeSite)
      .sort((a, b) => a.line - b.line);
    for (const signal of signals) {
      for (const key of SIGNAL_KEYS) {
        const value = signal.values[key];
        if (value === undefined) continue;
        if (seen[key] === undefined) seen[key] = value;
        else if (seen[key] !== value) lines.add(signal.line);
      }
    }
  }
  return [...lines].map((line) => ({ code: 'conflict', severity: 'error', line }));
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

/** A file that declares preferences, but not in any `User-agent: *` group. */
function starMissing(groups: readonly PreferenceGroup[]): PreferenceIssue[] {
  if (groups.some((g) => g.agents.includes('*') && declares(g))) return [];
  const first = groups.find(declares);
  const signal = first?.signals.find((s) => wholeSite(s) && hasValues(s));
  if (!first || !signal) return [];
  const bots = first.agents.filter((a) => BOT_TOKEN.test(a));
  return [{ code: 'star_missing', severity: 'warn', line: signal.line, bots }];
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
  const tokens = robotsTxt.split(/\r?\n/).map(parseRobotsLine);
  const { drafts, issues } = readGroups(tokens);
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
