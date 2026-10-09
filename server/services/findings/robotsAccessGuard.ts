/**
 * The hard rule for every robots.txt the WordPress plugin applies: what a
 * non-AI crawler may read must not change. Parsers disagree on group edges
 * (robotsEval follows RFC 9309 and Google; npm robots-parser ends a group at
 * a blank or unknown line), so each parser is compared with itself, before
 * and after, and a change in either one is a refusal.
 */
import robotsParser from 'robots-parser';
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

/** A concrete path that a rule value matches: `*` becomes `x`, a final `$` is dropped. */
function concretePath(value: string): string | null {
  if (!value.startsWith('/')) return null;
  return value.replace(/\$$/, '').replace(/\*/g, 'x') || '/';
}

/**
 * Percent-encode what a URL cannot carry (space, control, non-ASCII and a few
 * unsafe characters). Existing `%XX` escapes stay as they are, so the result
 * is a valid same-origin URL path and encoding twice changes nothing.
 */
function encodePath(path: string): string {
  return path.replace(/[^\x21-\x7e]|["<>`{}|\\^]/gu, (c) => encodeURIComponent(c));
}

export function probePaths(before: string, after: string): string[] {
  const paths = new Set<string>([
    '/',
    '/wp-admin/',
    '/wp-admin/admin-ajax.php',
    '/wp-content/uploads/x.jpg',
  ]);
  for (const text of [before, after]) {
    for (const raw of splitRobotsLines(text)) {
      const { field, value } = parseRobotsLine(raw);
      const name = (field ?? '').toLowerCase();
      if (name !== 'allow' && name !== 'disallow') continue;
      const p = concretePath(value.trim());
      if (p) {
        for (const form of [p, p.endsWith('/') ? `${p}x` : `${p}/x`]) {
          // robotsEval reads the raw rule text, robots-parser reads the encoded URL.
          paths.add(form);
          paths.add(encodePath(form));
        }
      }
    }
  }
  return [...paths];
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
  const changes: AccessChange[] = [];
  const paths = probePaths(before, after);
  const evalBefore = parseRobots(before);
  const evalAfter = parseRobots(after);
  const url = `${origin}/robots.txt`;
  const npmBefore = robotsParser(url, before);
  const npmAfter = robotsParser(url, after);
  for (const agent of NON_AI_AGENTS) {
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
