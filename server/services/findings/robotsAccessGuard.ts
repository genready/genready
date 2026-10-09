/**
 * The hard rule for every robots.txt the WordPress plugin applies: what a
 * non-AI crawler may read must not change. Parsers disagree on group edges
 * (robotsEval follows RFC 9309 and Google; npm robots-parser 3.0.1 skips blank
 * and colon-less lines, and ends a group at an unknown line that has a colon),
 * so each parser is compared with itself, before and after, and a change in
 * either one is a refusal.
 *
 * Known gap: Google reads only the `[A-Za-z_-]` prefix of a user-agent token
 * (for example `Googlebot 2`). Neither parser does, so the guard cannot see a
 * change made only through such lines.
 */
import robotsParser from 'robots-parser';
import { AI_CRAWLERS } from './artifacts';
import {
  isAllowed,
  parseRobots,
  parseRobotsLine,
  splitRobotsLines,
} from '../siteChecks/robotsEval';

export const NON_AI_AGENTS = [
  'Googlebot',
  'Bingbot',
  'DuckDuckBot',
  'Applebot',
  'YandexBot',
  'Baiduspider',
  'facebookexternalhit',
  'Twitterbot',
  'LinkedInBot',
  'AhrefsBot',
  'SemrushBot',
  'GenReadyGuardProbe',
] as const;

export interface AccessChange {
  agent: string;
  path: string;
  parser: 'robotsEval' | 'robots-parser';
  before: boolean;
  after: boolean;
}

/** Fillers for `*`: empty, a short literal, and a token no rule can contain. */
const WILDCARD_FILLERS = ['', 'x', 'genready-probe'];

/**
 * Work budget: agents x probes x rules. Above it the guard refuses instead of
 * blocking the single Node process. Measured at the edge: see the task report.
 */
export const MAX_GUARD_WORK = 15_000_000_000;

/**
 * The guard refuses instead of working: the file is too large, too long in a
 * line, or holds a user-agent token named like an Object.prototype key (robots-parser 3.0.1 uses Object.create(null), so this is a harmless, fail-closed refusal). The
 * caller must refuse the change (422). One class covers all three cases.
 */
export class RobotsGuardTooLargeError extends Error {
  constructor(reason: string) {
    super(`robots.txt refused by the access guard: ${reason}`);
    this.name = 'RobotsGuardTooLargeError';
  }
}

/**
 * Hard caps, checked on each file before any parsing. A WordPress robots.txt
 * is tiny, so these are far above real use and keep the worst case near 1 s.
 */
export const MAX_FILE_CHARS = 64 * 1024;
export const MAX_LINES = 1000;
export const MAX_USER_AGENT_LINES = 100;
export const MAX_VALUE_CHARS = 512;
export const MAX_RULE_LINES = 200;

/** Names that clash with plain-object keys. Refused to fail closed, whatever the parser does with them. */
function isUnsafeAgentToken(token: string): boolean {
  const lower = token.toLowerCase();
  return token in Object.prototype || lower in Object.prototype || lower === 'prototype';
}

const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;

function assertWithinCaps(label: string, text: string): void {
  if (text.length > MAX_FILE_CHARS) {
    throw new RobotsGuardTooLargeError(`${label} file is over ${MAX_FILE_CHARS} characters`);
  }
  const lines = splitRobotsLines(text);
  // A final newline leaves one empty trailing element; it is not a line.
  const lineCount = lines.length - (lines[lines.length - 1] === '' ? 1 : 0);
  if (lineCount > MAX_LINES) {
    throw new RobotsGuardTooLargeError(`${label} file has more than ${MAX_LINES} lines`);
  }
  let agentLines = 0;
  let ruleLines = 0;
  for (const raw of lines) {
    if (raw.length > MAX_VALUE_CHARS * 2 + 64) {
      throw new RobotsGuardTooLargeError(`${label} file has a line that is too long`);
    }
    const { field, value } = parseRobotsLine(raw);
    if (field === 'user-agent') {
      if (++agentLines > MAX_USER_AGENT_LINES) {
        throw new RobotsGuardTooLargeError(
          `${label} file has more than ${MAX_USER_AGENT_LINES} user-agent lines`,
        );
      }
      const token = value.trim();
      if (isUnsafeAgentToken(token)) {
        throw new RobotsGuardTooLargeError(
          `${label} file has an unsupported user-agent "${token}"`,
        );
      }
    } else if (field === 'allow' || field === 'disallow') {
      if (++ruleLines > MAX_RULE_LINES) {
        throw new RobotsGuardTooLargeError(
          `${label} file has more than ${MAX_RULE_LINES} Allow or Disallow lines`,
        );
      }
      if (value.length > MAX_VALUE_CHARS) {
        throw new RobotsGuardTooLargeError(
          `${label} file has a rule value over ${MAX_VALUE_CHARS} characters`,
        );
      }
      if (LONE_SURROGATE.test(value)) {
        throw new RobotsGuardTooLargeError(`${label} file has a rule with a lone surrogate`);
      }
    }
  }
}

/** Concrete paths that a rule value matches: `*` is expanded with several fillers, a final `$` is dropped. */
function concretePaths(value: string): string[] {
  if (!value) return [];
  const rooted = value.startsWith('/') ? value : `/${value}`;
  const base = rooted.replace(/\$$/, '');
  const out = new Set<string>();
  for (const filler of WILDCARD_FILLERS) out.add(base.replace(/\*/g, filler) || '/');
  return [...out];
}

/**
 * Percent-encode what a URL cannot carry (space, control, non-ASCII and a few
 * unsafe characters). Existing `%XX` escapes stay as they are, so the result
 * is a valid same-origin URL path and encoding twice changes nothing.
 */
function encodePath(path: string): string {
  try {
    return path.replace(/[^\x21-\x7e]|["<>`{}|\\^]/gu, (c) => encodeURIComponent(c));
  } catch {
    throw new RobotsGuardTooLargeError('a rule path cannot be encoded (lone surrogate)');
  }
}

/** robots-parser's own normalisation of a rule path: encodeURI, keeping existing escapes. */
function parserForm(path: string): string {
  try {
    return encodeURI(path).replace(/%25/g, '%');
  } catch {
    return path;
  }
}

function ruleValues(text: string): string[] {
  const values: string[] = [];
  for (const raw of splitRobotsLines(text)) {
    const { field, value } = parseRobotsLine(raw);
    if (field === 'allow' || field === 'disallow') values.push(value.trim());
  }
  return values;
}

export function probePaths(before: string, after: string): string[] {
  const paths = new Set<string>([
    '/',
    '/wp-admin/',
    '/wp-admin/admin-ajax.php',
    '/wp-content/uploads/x.jpg',
  ]);
  for (const value of [...ruleValues(before), ...ruleValues(after)]) {
    for (const p of concretePaths(value)) {
      for (const form of [p, p.endsWith('/') ? `${p}x` : `${p}/x`]) {
        // robotsEval reads the raw rule text, robots-parser reads the encoded URL.
        paths.add(form);
        paths.add(encodePath(form));
        paths.add(encodePath(parserForm(form)));
      }
    }
  }
  return [...paths];
}

/** The fixed floor plus every other named, non-AI user-agent token in either file. */
function watchedAgents(before: string, after: string): string[] {
  const ai = new Set(AI_CRAWLERS.map((b) => b.toLowerCase()));
  const seen = new Set<string>();
  const agents: string[] = [];
  const add = (name: string) => {
    const key = name.toLowerCase();
    if (!name || name === '*' || ai.has(key) || seen.has(key)) return;
    seen.add(key);
    agents.push(name);
  };
  for (const name of NON_AI_AGENTS) add(name);
  for (const text of [before, after]) {
    for (const raw of splitRobotsLines(text)) {
      const { field, value } = parseRobotsLine(raw);
      if (field === 'user-agent') add(value.trim());
    }
  }
  return agents;
}

function npmAllowed(
  parser: ReturnType<typeof robotsParser>,
  origin: string,
  path: string,
  agent: string,
): boolean {
  const result = parser.isAllowed(`${origin}${encodePath(path)}`, agent);
  // undefined means robots-parser skipped the URL (other origin or invalid).
  // Treating that as "allowed" on both sides would hide a real change.
  if (result === undefined) {
    throw new Error(`robots-parser could not evaluate ${origin}${path} for ${agent}`);
  }
  return result;
}

/** The longest run of user-agent lines with no rule line between them. */
function longestAgentRun(text: string): number {
  let longest = 1;
  let run = 0;
  for (const raw of splitRobotsLines(text)) {
    const { field } = parseRobotsLine(raw);
    if (field === 'user-agent') longest = Math.max(longest, ++run);
    else if (field === 'allow' || field === 'disallow') run = 0;
  }
  return longest;
}

/** Fixed cost of one match, in characters, so many short items still count. */
const MATCH_OVERHEAD = 8;

/**
 * Cost model: matching one rule against one path is about rule length x path
 * length plus a fixed cost, so the total is (agent sizes) x (probe sizes) x
 * (rule sizes in the larger file) x (longest run of user-agent lines). Each
 * size is its length plus MATCH_OVERHEAD.
 */
export function estimateWork(
  agents: readonly string[],
  paths: readonly string[],
  before: string,
  after: string,
): number {
  const sum = (items: readonly string[]) =>
    items.reduce((n, item) => n + item.length + MATCH_OVERHEAD, 0);
  // A rule is stored once for each user-agent line in its run, so a run of
  // repeated lines multiplies the rules the parsers must test.
  const ruleSize = (text: string) => sum(ruleValues(text)) * longestAgentRun(text);
  return sum(agents) * sum(paths) * Math.max(ruleSize(before), ruleSize(after), 1);
}

export function nonAiAccessChanges(before: string, after: string, origin: string): AccessChange[] {
  assertWithinCaps('before', before);
  assertWithinCaps('after', after);
  if (new URL(origin).origin !== origin) {
    throw new Error(`origin must be scheme and host only, got "${origin}"`);
  }
  const paths = probePaths(before, after);
  const agents = watchedAgents(before, after);
  const work = estimateWork(agents, paths, before, after);
  if (work > MAX_GUARD_WORK) {
    throw new RobotsGuardTooLargeError(`work ${work} is over ${MAX_GUARD_WORK}`);
  }

  const changes: AccessChange[] = [];
  const evalBefore = parseRobots(before);
  const evalAfter = parseRobots(after);
  const url = `${origin}/robots.txt`;
  const npmBefore = robotsParser(url, before);
  const npmAfter = robotsParser(url, after);
  for (const agent of agents) {
    for (const path of paths) {
      const a = isAllowed(evalBefore, agent, path);
      const b = isAllowed(evalAfter, agent, path);
      if (a !== b) changes.push({ agent, path, parser: 'robotsEval', before: a, after: b });
      const c = npmAllowed(npmBefore, origin, path, agent);
      const d = npmAllowed(npmAfter, origin, path, agent);
      if (c !== d) changes.push({ agent, path, parser: 'robots-parser', before: c, after: d });
    }
  }
  return changes;
}
