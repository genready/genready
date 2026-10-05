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

export function parseRobots(content: string): RobotsRules {
  const groups = new Map<string, RobotsRule[]>();
  let currentAgents: string[] = [];
  let lastWasAgent = false;

  for (const rawLine of splitRobotsLines(content)) {
    const { field, value } = parseRobotsLine(rawLine);
    if (field === null) continue;

    if (field === 'user-agent') {
      if (!lastWasAgent) currentAgents = [];
      currentAgents.push(value.toLowerCase());
      for (const agent of currentAgents) {
        if (!groups.has(agent)) groups.set(agent, []);
      }
      lastWasAgent = true;
    } else if (field === 'allow' || field === 'disallow') {
      lastWasAgent = false;
      if (field === 'disallow' && value === '') continue; // empty disallow = allow all
      for (const agent of currentAgents) {
        groups.get(agent)?.push({ allow: field === 'allow', path: value });
      }
    }
    // Any other record (Sitemap, Crawl-delay, unknown) leaves the group as it is.
  }
  return { groups };
}

/**
 * Does a robots.txt rule path match the start of `path`? `*` matches any
 * run of characters and a trailing `$` anchors the end, as Google reads them.
 * It tracks the set of reachable positions in `path`, so it is linear in
 * pattern length times path length. A regex built from the rule backtracks
 * exponentially on patterns such as `/*a*a*a*a*b`.
 */
function ruleMatches(rulePath: string, path: string): boolean {
  const anchored = rulePath.endsWith('$');
  const pattern = anchored ? rulePath.slice(0, -1) : rulePath;
  let reachable: boolean[] = new Array(path.length + 1).fill(false);
  reachable[0] = true;
  for (const ch of pattern) {
    const next: boolean[] = new Array(path.length + 1).fill(false);
    let any = false;
    if (ch === '*') {
      const first = reachable.indexOf(true);
      for (let p = first; p <= path.length; p++) next[p] = true;
      any = first !== -1;
    } else {
      for (let p = 0; p < path.length; p++) {
        if (reachable[p] && path[p] === ch) {
          next[p + 1] = true;
          any = true;
        }
      }
    }
    if (!any) return false;
    reachable = next;
  }
  return anchored ? reachable[path.length] : true;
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
