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
export const MAX_GUARD_WORK = 400_000;

/** The file is too large to compare in bounded time. The caller must refuse the change (422). */
export class RobotsGuardTooLargeError extends Error {
  constructor(work: number) {
    super(`robots.txt is too large for the access guard (work ${work} > ${MAX_GUARD_WORK})`);
    this.name = 'RobotsGuardTooLargeError';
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
  return path.replace(/[^\x21-\x7e]|["<>`{}|\\^]/gu, (c) => encodeURIComponent(c));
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

export function nonAiAccessChanges(before: string, after: string, origin: string): AccessChange[] {
  if (new URL(origin).origin !== origin) {
    throw new Error(`origin must be scheme and host only, got "${origin}"`);
  }
  const paths = probePaths(before, after);
  const agents = watchedAgents(before, after);
  const rules = Math.max(ruleValues(before).length, ruleValues(after).length, 1);
  const work = agents.length * paths.length * rules;
  if (work > MAX_GUARD_WORK) throw new RobotsGuardTooLargeError(work);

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
