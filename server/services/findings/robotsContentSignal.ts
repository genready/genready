/**
 * Declares AI usage preferences (Content-Signal) in a robots.txt the unblock
 * pass already produced, and repairs broken signal lines. It never changes
 * what a crawler may read: the result is checked with robotsEval and
 * robots-parser, and discarded on any difference.
 * Spec: docs/superpowers/specs/2026-10-04-content-signals-design.md (Unit 4)
 */
import robotsParser from 'robots-parser';
import { SIGNAL_KEYS, type AiUsagePreferences } from '@shared/aiUsagePreferences';
import { isAllowed, parseRobots, parseRobotsLine } from '../siteChecks/robotsEval';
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
  const lines = text.split(/\r?\n/).map((raw) => {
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
  const out = text.split(/\r?\n/).flatMap((raw, i) => {
    const { field, value } = parseRobotsLine(raw);
    if (!bad.has(i) || field !== 'content-signal') return [raw];
    count += 1;
    const cleaned = cleanSignalValue(value);
    return cleaned === '' ? [] : [`Content-Signal: ${cleaned}`];
  });
  return { text: out.join('\n'), count };
}

/** Moves lines between User-agent lines, or before any group, to the end of a group. */
function moveMisplaced(text: string): Step {
  const prefs = analyzeAiUsagePreferences(text);
  const between = issueLines(prefs, ['between_agents']);
  const outside = issueLines(prefs, ['outside_group']);
  if (between.size === 0 && outside.size === 0) return { text, count: 0 };

  const lines = text.split(/\r?\n/);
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
  const joined = lines
    .flatMap((raw, i) => [...(moving.has(i) ? [] : [raw]), ...(insertAfter.get(i) ?? [])])
    .join('\n');
  const result =
    appended.length > 0 ? `${joined.trimEnd()}\n\nUser-agent: *\n${appended.join('\n')}\n` : joined;
  return { text: result, count: moving.size };
}

/**
 * The preferences the file already declares, when every Content-Signal line
 * that applies to the whole site agrees. Added lines repeat the owner's
 * choice instead of our default.
 */
function ownerSignal(prefs: AiUsagePreferences): string | null {
  const declared = new Set(
    prefs.groups
      .flatMap((g) => g.signals)
      .filter((s) => s.syntax === 'content-signal' && Object.keys(s.values).length > 0)
      .map((s) =>
        SIGNAL_KEYS.filter((k) => s.values[k] !== undefined)
          .map((k) => `${k}=${s.values[k]}`)
          .join(', '),
      ),
  );
  return declared.size === 1 ? [...declared][0] : null;
}

function addMissing(text: string, bots: readonly string[], signal: string): Step {
  const prefs = analyzeAiUsagePreferences(text);
  const botSet = new Set(bots.map((b) => b.toLowerCase()));
  const targets = prefs.groups.filter(
    (g) =>
      (g.agents.includes('*') || g.agents.some((a) => botSet.has(a))) &&
      !g.fullyDisallowed &&
      !g.signals.some((s) => Object.keys(s.values).length > 0),
  );
  const after = new Set(targets.map((g) => g.endLine - 1));
  const joined = text
    .split(/\r?\n/)
    .flatMap((raw, i) => (after.has(i) ? [raw, `Content-Signal: ${signal}`] : [raw]))
    .join('\n');
  if (prefs.groups.some((g) => g.agents.includes('*'))) {
    return { text: joined, count: targets.length };
  }
  return {
    text: `${joined.trimEnd()}\n\nUser-agent: *\nContent-Signal: ${signal}\n`,
    count: targets.length + 1,
  };
}

function checkPaths(text: string, pagePath?: string | null): string[] {
  const paths = new Set<string>(['/']);
  if (pagePath) paths.add(pagePath);
  for (const raw of text.split(/\r?\n/)) {
    if (paths.size >= MAX_CHECK_PATHS) break;
    const { field, value } = parseRobotsLine(raw);
    if ((field === 'allow' || field === 'disallow') && value.startsWith('/')) {
      paths.add(value.replace(/[*$].*$/, '') || '/');
    }
  }
  return [...paths];
}

/**
 * Google's reading (robotsEval) must not change for any crawler. robots-parser
 * may only change toward Google's reading: moving a misplaced line does that.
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
  for (const path of checkPaths(before, pagePath)) {
    const url = `${CHECK_ORIGIN}${path}`;
    for (const agent of agents) {
      const google = isAllowed(evalBefore, agent, path);
      if (isAllowed(evalAfter, agent, path) !== google) return false;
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

export function applyContentSignal(
  text: string,
  bots: readonly string[],
  signal: string,
  pagePath?: string | null,
): ContentSignalPass {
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
  if (!sameAccess(text, added.text, [...bots, ...NON_AI_CRAWLERS], pagePath)) {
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
