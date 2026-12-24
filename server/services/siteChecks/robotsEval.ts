/**
 * Minimal RFC 9309-style robots.txt evaluator.
 * Group selection: a bot uses its own user-agent group if one exists,
 * otherwise the '*' group. Rule matching: longest path prefix wins;
 * on equal length, Allow beats Disallow. Empty Disallow means allow-all.
 * Group boundaries: a run of user-agent lines ends only at an allow or
 * disallow rule (RFC 9309 §2.2.4, and Google's parser). Sitemap,
 * Crawl-delay, unknown fields and blank lines do not end it.
 */

import { nextTurn, turnIsOver } from '../../utils/eventLoopTurns';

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
const MAX_RULE_ENTRIES = 250_000;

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
const SURROGATE_PAIR = /[\ud800-\udbff][\udc00-\udfff]/;

/**
 * Limits that keep a check short, whatever the file holds. A step is one
 * character of a rule tried at one place of the path, about 5 ns on our host.
 * Normal files stay far below them.
 */
export const MAX_MATCH_STEPS = 10_000_000;
/** For a check that cannot give other work a turn. */
const MAX_SYNC_STEPS = 20_000_000;
/** For all pages and bots of one report together. It grows with the pages. */
const MIN_REPORT_STEPS = 200_000_000;
const REPORT_STEPS_PER_PAGE = 400_000;
/** What one rule costs before its first character. */
const RULE_STEPS = 2;
/** Look at the clock after this many steps, about 5 ms. */
const STEPS_PER_LOOK = 1_000_000;

/** The check reached its limit, so we do not know what the rules say. */
export class RobotsLimitError extends Error {
  constructor() {
    super('The robots.txt rules take too long to check.');
    this.name = 'RobotsLimitError';
  }
}

/** Steps that are left for one check, or for several checks together. */
export interface CheckBudget {
  steps: number;
}

export function checkBudget(steps = MAX_SYNC_STEPS): CheckBudget {
  return { steps };
}

function spend(budget: CheckBudget, steps: number): void {
  budget.steps -= steps;
  if (budget.steps < 0) throw new RobotsLimitError();
}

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
function ruleMatches(rulePath: string, path: string, budget: CheckBudget): boolean {
  const anchored = rulePath.endsWith('$');
  const end = anchored ? rulePath.length - 1 : rulePath.length;
  if (positions.length < path.length + 1) positions = new Int32Array(path.length + 1);
  // Up to the first wildcard there is one place to be, so compare directly.
  let start = 0;
  while (start < end && rulePath.charCodeAt(start) !== STAR) {
    if (path.charCodeAt(start) !== rulePath.charCodeAt(start)) break;
    start++;
  }
  spend(budget, start + RULE_STEPS);
  if (start < end && rulePath.charCodeAt(start) !== STAR) return false;
  const reach = positions;
  reach[0] = start;
  let count = 1;
  for (let i = start; i < end; i++) {
    const ch = rulePath.charCodeAt(i);
    if (ch === STAR) {
      // A run of wildcards reads as one.
      while (i + 1 < end && rulePath.charCodeAt(i + 1) === STAR) i++;
      const first = reach[0];
      count = path.length - first + 1;
      spend(budget, count);
      for (let k = 0; k < count; k++) reach[k] = first + k;
      continue;
    }
    spend(budget, count);
    let next = 0;
    for (let k = 0; k < count; k++) {
      const p = reach[k];
      if (p < path.length && path.charCodeAt(p) === ch) reach[next++] = p + 1;
    }
    if (next === 0) return false;
    count = next;
  }
  if (anchored && reach[count - 1] !== path.length) return false;
  return !SURROGATE_PAIR.test(rulePath);
}

const NO_RULES: readonly RobotsRule[] = [];

function groupFor(rules: RobotsRules, bot: string): readonly RobotsRule[] {
  return rules.groups.get(bot.toLowerCase()) ?? rules.groups.get('*') ?? NO_RULES;
}

/** The longest rule counts, and Allow wins a tie. */
function better(best: RobotsRule | null, rule: RobotsRule): RobotsRule {
  if (best === null || rule.path.length > best.path.length) return rule;
  return rule.path.length === best.path.length && rule.allow ? rule : best;
}

/**
 * May this bot read this path? With a budget it throws RobotsLimitError when
 * the budget is used up. Without one it has no limit, so the caller must keep
 * the file, the path and the number of calls small.
 */
export function isAllowed(
  rules: RobotsRules,
  bot: string,
  path: string,
  budget: CheckBudget = { steps: Number.POSITIVE_INFINITY },
): boolean {
  let best: RobotsRule | null = null;
  for (const rule of groupFor(rules, bot)) {
    if (ruleMatches(rule.path, path, budget)) best = better(best, rule);
  }
  return best === null ? true : best.allow;
}

/** The answers for one path. Bots that share rules share the work and the budget. */
export function pathCheck(
  rules: RobotsRules,
  path: string,
  budget = checkBudget(),
): (bot: string) => boolean {
  const tried = new Map<RobotsRule, boolean>();
  const matches = (rule: RobotsRule): boolean => {
    const known = tried.get(rule);
    if (known !== undefined) return known;
    const answer = ruleMatches(rule.path, path, budget);
    tried.set(rule, answer);
    return answer;
  };
  return (bot) => {
    let best: RobotsRule | null = null;
    for (const rule of groupFor(rules, bot)) if (matches(rule)) best = better(best, rule);
    return best === null ? true : best.allow;
  };
}

/** Each rule once, with the places of the groups that hold it. */
function groupsOfRules(groups: ReadonlyArray<readonly RobotsRule[]>): Map<RobotsRule, number[]> {
  const groupsOf = new Map<RobotsRule, number[]>();
  groups.forEach((group, place) => {
    for (const rule of group) {
      const places = groupsOf.get(rule);
      if (places) places.push(place);
      else groupsOf.set(rule, [place]);
    }
  });
  return groupsOf;
}

/**
 * For each path, the bots that may not read it. Bots often share rules, so
 * each rule is tried once per path. Other work gets regular turns. Throws
 * RobotsLimitError when the check takes too long.
 */
export async function blockedBots(
  rules: RobotsRules,
  bots: readonly string[],
  paths: readonly string[],
  maxSteps = Math.max(MIN_REPORT_STEPS, REPORT_STEPS_PER_PAGE * paths.length),
): Promise<string[][]> {
  while (turnIsOver()) await nextTurn();
  const groups = [...new Set(bots.map((bot) => groupFor(rules, bot)))];
  const placeOf = bots.map((bot) => groups.indexOf(groupFor(rules, bot)));
  const groupsOf = [...groupsOfRules(groups)];

  const oneMatch = checkBudget();
  let left = maxSteps;
  let sinceLook = 0;
  const result: string[][] = [];
  for (const path of paths) {
    const best = new Array<RobotsRule | null>(groups.length).fill(null);
    for (const [rule, places] of groupsOf) {
      if (sinceLook >= STEPS_PER_LOOK) {
        while (turnIsOver()) await nextTurn();
        sinceLook = 0;
      }
      oneMatch.steps = MAX_MATCH_STEPS;
      if (ruleMatches(rule.path, path, oneMatch)) {
        for (const place of places) best[place] = better(best[place], rule);
      }
      const used = MAX_MATCH_STEPS - oneMatch.steps;
      sinceLook += used;
      left -= used;
      if (left < 0) throw new RobotsLimitError();
    }
    result.push(bots.filter((_, i) => best[placeOf[i]]?.allow === false));
  }
  return result;
}
