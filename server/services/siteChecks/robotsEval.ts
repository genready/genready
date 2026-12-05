/**
 * Minimal RFC 9309-style robots.txt evaluator.
 * Group selection: a bot uses its own user-agent group if one exists,
 * otherwise the '*' group. Rule matching: longest path prefix wins;
 * on equal length, Allow beats Disallow. Empty Disallow means allow-all.
 * Group boundaries: a run of user-agent lines ends only at an allow or
 * disallow rule (RFC 9309 §2.2.4, and Google's parser). Sitemap,
 * Crawl-delay, unknown fields and blank lines do not end it.
 */

/**
 * Lines as Google and robots-parser read them: CR LF, a lone LF and a lone
 * CR each end a line. Splitting on LF alone hides a rule behind a lone CR.
 */
export function splitRobotsLines(text: string): string[] {
  return text.split(/\r\n|\r|\n/);
}

export interface RobotsLine {
  /** Lower-case field name, with user-agent spellings normalised; null for blank/comment lines. */
  field: string | null;
  value: string;
}

/**
 * One line, tokenised the way Google reads it: comments stripped, field names
 * case-insensitive, and `useragent:`, `user agent:` and a colon-less
 * `User-agent Googlebot` all read as user-agent lines.
 */
export function parseRobotsLine(rawLine: string): RobotsLine {
  const line = rawLine.replace(/#.*$/, '').trim();
  if (!line) return { field: null, value: '' };
  const colon = line.indexOf(':');
  if (colon === -1) {
    const bare = /^user[-\s]?agent\s+(\S.*)$/i.exec(line);
    return bare ? { field: 'user-agent', value: bare[1].trim() } : { field: null, value: '' };
  }
  const name = line.slice(0, colon).trim().toLowerCase();
  const field = /^user[-\s]?agent$/.test(name) ? 'user-agent' : name;
  return { field, value: line.slice(colon + 1).trim() };
}

interface RobotsRule {
  allow: boolean;
  path: string;
}

export interface RobotsRules {
  groups: Map<string, RobotsRule[]>;
}

/**
 * Most rule entries one file stores (one entry = one rule for one agent). A
 * group of n agent lines with m rules is n*m entries, so a hostile file under
 * the 500 KiB cap made hundreds of millions (audit run-3). Past the cap the
 * rest is not stored: only that site's own report reads less of its file.
 */
const MAX_RULE_ENTRIES = 100_000;

export function parseRobots(content: string): RobotsRules {
  const groups = new Map<string, RobotsRule[]>();
  let currentAgents = new Set<string>();
  let lastWasAgent = false;
  let entries = 0;

  for (const rawLine of splitRobotsLines(content)) {
    const { field, value } = parseRobotsLine(rawLine);
    if (field === null) continue;

    if (field === 'user-agent') {
      if (!lastWasAgent) currentAgents = new Set();
      const agent = value.toLowerCase();
      currentAgents.add(agent);
      if (!groups.has(agent)) groups.set(agent, []);
      lastWasAgent = true;
    } else if (field === 'allow' || field === 'disallow') {
      lastWasAgent = false;
      if (field === 'disallow' && value === '') continue; // empty disallow = allow all
      const rule = { allow: field === 'allow', path: value }; // one object, shared by the group
      for (const agent of currentAgents) {
        if (entries >= MAX_RULE_ENTRIES) break;
        groups.get(agent)?.push(rule);
        entries++;
      }
    }
    // Any other record (Sitemap, Crawl-delay, unknown) leaves the group as it is.
  }
  return { groups };
}

const STAR = 42; // '*'
const isHighSurrogate = (c: number) => c >= 0xd800 && c <= 0xdbff;
const isLowSurrogate = (c: number) => c >= 0xdc00 && c <= 0xdfff;

/** Reused buffer of reachable positions; matching is synchronous, so one is enough. */
let positions = new Int32Array(256);

/**
 * Does a robots.txt rule path match the start of `path`? `*` matches any
 * run of characters and a trailing `$` anchors the end, as Google reads them.
 * It keeps the sorted list of reachable positions in `path` (Google's
 * algorithm), so it is linear in pattern length times path length and
 * allocates nothing per character. A regex built from the rule backtracks
 * exponentially on patterns such as `/*a*a*a*a*b`. A pattern character
 * outside the BMP (a surrogate pair) never equals one code unit of `path`,
 * so it never matches.
 */
function ruleMatches(rulePath: string, path: string): boolean {
  const anchored = rulePath.endsWith('$');
  const end = anchored ? rulePath.length - 1 : rulePath.length;
  if (positions.length < path.length + 1) positions = new Int32Array(path.length + 1);
  const reach = positions;
  reach[0] = 0;
  let count = 1;
  for (let i = 0; i < end; i++) {
    const ch = rulePath.charCodeAt(i);
    if (ch === STAR) {
      const first = reach[0];
      count = path.length - first + 1;
      for (let k = 0; k < count; k++) reach[k] = first + k;
      continue;
    }
    if (isHighSurrogate(ch) && i + 1 < end && isLowSurrogate(rulePath.charCodeAt(i + 1))) {
      return false;
    }
    let next = 0;
    for (let k = 0; k < count; k++) {
      const p = reach[k];
      if (p < path.length && path.charCodeAt(p) === ch) reach[next++] = p + 1;
    }
    if (next === 0) return false;
    count = next;
  }
  return anchored ? reach[count - 1] === path.length : true;
}

export function isAllowed(rules: RobotsRules, bot: string, path: string): boolean {
  const group = rules.groups.get(bot.toLowerCase()) ?? rules.groups.get('*');
  if (!group || group.length === 0) return true;

  let best: RobotsRule | null = null;
  for (const rule of group) {
    if (!ruleMatches(rule.path, path)) continue;
    if (
      best === null ||
      rule.path.length > best.path.length ||
      (rule.path.length === best.path.length && rule.allow && !best.allow)
    ) {
      best = rule;
    }
  }
  return best === null ? true : best.allow;
}
