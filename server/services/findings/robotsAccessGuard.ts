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
  type RobotsRules,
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
 * Work budget for one call, in the units of `estimateWork` (about 1 ns
 * each). Above it the guard refuses instead of blocking the single Node
 * process. On the production host class (2 cores) the slowest input the caps
 * and this budget let through ran in 0.64 s. See the task-4 report, fix
 * round 4, before you change it or a COST weight.
 */
export const MAX_GUARD_WORK = 700_000_000;

/**
 * The guard refuses instead of working: the input is outside the caps below,
 * over the work budget, or holds a user-agent token named like an
 * Object.prototype key (robots-parser 3.0.1 uses Object.create(null), so that
 * refusal is harmless and fails closed). The caller must refuse the change
 * (422). One class covers every refusal.
 */
export class RobotsGuardTooLargeError extends Error {
  constructor(reason: string) {
    super(`robots.txt refused by the access guard: ${reason}`);
    this.name = 'RobotsGuardTooLargeError';
  }
}

/**
 * Hard caps on the input shape, checked on each file before any parsing. A
 * WordPress robots.txt is small, so these are far above real use.
 */
export const MAX_FILE_CHARS = 64 * 1024;
export const MAX_LINES = 1000;
export const MAX_USER_AGENT_LINES = 100;
/** Raw rule value length (also bounds the line length). */
export const MAX_VALUE_CHARS = 512;
/** Rule value length in the form robots-parser stores (encodeURI): CJK is up to 9x longer. */
export const MAX_ENCODED_VALUE_CHARS = 1024;
/** `*` per rule value. Real files use 1 or 2; each `*` adds a long filler to the probes. */
export const MAX_WILDCARDS_PER_RULE = 8;
export const MAX_RULE_LINES = 500;
/**
 * Both parsers store a rule once for each user-agent line of its group, so a
 * group of N user-agent lines multiplies its rules by N. This caps the sum of
 * (rule lines x user-agent lines of their group), which bounds parse time and
 * memory before parsing.
 */
export const MAX_RULE_ENTRIES = 2000;
/**
 * One token may appear at most this often in one group. Both parsers keep the
 * copies (the rules are stored again for each copy), so repeats only add cost.
 */
export const MAX_AGENT_REPEATS_IN_GROUP = 2;

/**
 * The change list stops at this length. Any change is a refusal, so a longer
 * list adds nothing, and an uncut one can reach millions of objects on the
 * single production process.
 */
export const MAX_REPORTED_CHANGES = 1000;

/** Names that clash with plain-object keys. Refused to fail closed, whatever the parser does with them. */
function isUnsafeAgentToken(token: string): boolean {
  const lower = token.toLowerCase();
  return token in Object.prototype || lower in Object.prototype || lower === 'prototype';
}

const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;

/** robots-parser's user-agent key: lower case, version (`/...`) cut off, trimmed. */
function npmAgentKey(token: string): string {
  const lower = token.toLowerCase();
  const slash = lower.indexOf('/');
  return (slash > -1 ? lower.slice(0, slash) : lower).trim();
}

function assertRuleValue(label: string, value: string): void {
  if (value.length > MAX_VALUE_CHARS) {
    throw new RobotsGuardTooLargeError(
      `${label} file has a rule value over ${MAX_VALUE_CHARS} characters`,
    );
  }
  if (LONE_SURROGATE.test(value)) {
    throw new RobotsGuardTooLargeError(`${label} file has a rule with a lone surrogate`);
  }
  if (parserForm(value).length > MAX_ENCODED_VALUE_CHARS) {
    throw new RobotsGuardTooLargeError(
      `${label} file has a rule value over ${MAX_ENCODED_VALUE_CHARS} characters once encoded`,
    );
  }
  let stars = 0;
  for (const ch of value) if (ch === '*') stars++;
  if (stars > MAX_WILDCARDS_PER_RULE) {
    throw new RobotsGuardTooLargeError(
      `${label} file has a rule with more than ${MAX_WILDCARDS_PER_RULE} wildcards`,
    );
  }
}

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
  let ruleEntries = 0;
  // A group as robotsEval reads it: user-agent lines up to the next rule.
  // robots-parser's groups are never larger, so this bounds both parsers.
  let group = new Map<string, number>();
  let groupSize = 0;
  let lastWasAgent = false;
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
      if (!lastWasAgent) {
        group = new Map();
        groupSize = 0;
      }
      lastWasAgent = true;
      groupSize++;
      const key = npmAgentKey(token);
      const repeats = (group.get(key) ?? 0) + 1;
      if (repeats > MAX_AGENT_REPEATS_IN_GROUP) {
        throw new RobotsGuardTooLargeError(
          `${label} file repeats user-agent "${token}" more than ${MAX_AGENT_REPEATS_IN_GROUP} times in one group`,
        );
      }
      group.set(key, repeats);
    } else if (field === 'allow' || field === 'disallow') {
      lastWasAgent = false;
      if (++ruleLines > MAX_RULE_LINES) {
        throw new RobotsGuardTooLargeError(
          `${label} file has more than ${MAX_RULE_LINES} Allow or Disallow lines`,
        );
      }
      ruleEntries += groupSize;
      if (ruleEntries > MAX_RULE_ENTRIES) {
        throw new RobotsGuardTooLargeError(
          `${label} file stores more than ${MAX_RULE_ENTRIES} rules across its user-agents`,
        );
      }
      assertRuleValue(label, value);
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

/** `encodedPath` is a probe already passed through encodePath. */
function npmAllowed(
  parser: ReturnType<typeof robotsParser>,
  origin: string,
  encodedPath: string,
  agent: string,
): boolean {
  const result = parser.isAllowed(`${origin}${encodedPath}`, agent);
  // undefined means robots-parser skipped the URL (other origin or invalid).
  // Treating that as "allowed" on both sides would hide a real change.
  if (result === undefined) {
    throw new Error(`robots-parser could not evaluate ${origin}${encodedPath} for ${agent}`);
  }
  return result;
}

/**
 * Cost weights, in units of about 1 ns on the production host class (2
 * cores), measured as upper bounds (fix round 4 of the task-4 report). Both
 * matchers (robotsEval and robots-parser) keep a list of reachable positions
 * in the path. Up to the first `*` of a rule the list holds one position, so
 * each rule character is one LITERAL step. From the first `*` on, each rule
 * character can cost one STAR step per path character.
 */
const COST = {
  /** One isAllowed call: URL parse, group lookup. */
  call: 1000,
  /** Each path character of one isAllowed call (URL parse, encoding). */
  callChar: 4,
  /** One rule tried against one path. */
  pair: 40,
  /** One rule character before the first `*`, against one path. */
  literal: 5,
  /** One rule character from the first `*` on, against one path character. */
  star: 1.6,
  /** One stored rule character (parsing, encoding, class keys), per stored copy. */
  store: 20,
};

/** Characters of every stored rule copy, plus a fixed 16 per copy, in all four parsed files. */
function storedChars(evalFiles: RobotsRules[], npmTables: NpmRuleTable[]): number {
  let n = 0;
  for (const rules of evalFiles) {
    for (const group of rules.groups.values()) for (const r of group) n += r.path.length + 16;
  }
  for (const table of npmTables) {
    for (const key of Object.keys(table)) {
      const group = table[key];
      if (Array.isArray(group)) for (const r of group) n += String(r?.pattern).length + 16;
    }
  }
  return n;
}

type NpmRobots = ReturnType<typeof robotsParser>;
interface NpmRule {
  pattern: string;
  allow: boolean;
}
type NpmRuleTable = Record<string, NpmRule[] | undefined>;

/**
 * The rule table robots-parser 3.0.1 built (its `_rules` field). Reading the
 * parser's own table gives the exact groups, with rules in the encoded form it
 * matches. If a future version changes the shape, the guard refuses (fail
 * closed).
 */
function npmRuleTable(parser: NpmRobots): NpmRuleTable {
  const table = (parser as unknown as { _rules?: unknown })._rules;
  if (typeof table !== 'object' || table === null) {
    throw new RobotsGuardTooLargeError('robots-parser rule table is not readable');
  }
  return table as NpmRuleTable;
}

/** The rules robots-parser applies to `agent`, as its `_getRule` selects them. */
function npmGroup(table: NpmRuleTable, agent: string): NpmRule[] {
  const rules = table[npmAgentKey(agent)] || table['*'] || [];
  if (!Array.isArray(rules)) {
    throw new RobotsGuardTooLargeError('robots-parser rule table has an unknown shape');
  }
  return rules;
}

/** The rules robotsEval applies to `agent`, as its `isAllowed` selects them. */
function evalGroup(rules: RobotsRules, agent: string): { path: string; allow: boolean }[] {
  return rules.groups.get(agent.toLowerCase()) ?? rules.groups.get('*') ?? [];
}

/**
 * Agents whose selected group has the same content, before and after, get
 * the same verdict for every path in that parser. Each class is evaluated
 * once, so the 12 fixed agents that fall back to `*` cost one evaluation, and
 * so do 100 user-agent lines that share one group.
 */
interface AgentClass {
  agent: string;
  /** Rules in the class's groups, before + after. */
  rules: number;
  /** Rule characters before the first `*`, before + after. */
  literal: number;
  /** Rule characters from the first `*` on, before + after. */
  starred: number;
}

interface ParserClasses {
  /** Class index of each watched agent, in agent order. */
  ofAgent: number[];
  classes: AgentClass[];
}

/** Character counts of a group of rule texts (see AgentClass). */
function groupCounts(texts: readonly string[]): { literal: number; starred: number } {
  let literal = 0;
  let starred = 0;
  for (const text of texts) {
    const star = text.indexOf('*');
    literal += star < 0 ? text.length : star;
    starred += star < 0 ? 0 : text.length - star;
  }
  return { literal, starred };
}

function classify<Rule extends { allow: boolean }>(
  agents: readonly string[],
  groupOf: (agent: string) => [readonly Rule[], readonly Rule[]],
  textOf: (rule: Rule) => string,
): ParserClasses {
  const keyOfGroup = new Map<object, string>();
  const groupKey = (group: readonly Rule[]) => {
    let key = keyOfGroup.get(group);
    if (key === undefined) {
      key = JSON.stringify(
        group.map((rule) => {
          const text = textOf(rule);
          if (typeof text !== 'string') {
            throw new RobotsGuardTooLargeError('robots-parser rule table has an unknown shape');
          }
          return [rule.allow === true, text];
        }),
      );
      keyOfGroup.set(group, key);
    }
    return key;
  };
  const indexOfKey = new Map<string, number>();
  const classes: AgentClass[] = [];
  const ofAgent = agents.map((agent) => {
    const [before, after] = groupOf(agent);
    const key = `${groupKey(before)}\n${groupKey(after)}`;
    let index = indexOfKey.get(key);
    if (index === undefined) {
      index = classes.length;
      indexOfKey.set(key, index);
      const b = groupCounts(before.map(textOf));
      const a = groupCounts(after.map(textOf));
      classes.push({
        agent,
        rules: before.length + after.length,
        literal: b.literal + a.literal,
        starred: b.starred + a.starred,
      });
    }
    return index;
  });
  return { ofAgent, classes };
}

interface GuardPlan {
  agents: string[];
  paths: string[];
  /** The probes as robots-parser receives them (encodePath). */
  encoded: string[];
  evalBefore: RobotsRules;
  evalAfter: RobotsRules;
  npmBefore: NpmRobots;
  npmAfter: NpmRobots;
  evalClasses: ParserClasses;
  npmClasses: ParserClasses;
  work: number;
}

/**
 * Cost model, an upper bound in COST units. For each parser and each class
 * of agents, over all probes P (in that parser's form; robots-parser matches
 * the encoded forms) and both files:
 *   2 x (|P| x call + chars(P) x callChar)
 *   + |P| x (rules x pair + literal x literal)
 *   + starred x star x (chars(P) + |P|)
 * The total is the sum over both parsers and every class, plus `store` for
 * each character of every stored rule copy (parse and set-up cost).
 */
function planGuard(before: string, after: string, origin: string): GuardPlan {
  const paths = probePaths(before, after);
  const agents = watchedAgents(before, after);
  const evalBefore = parseRobots(before);
  const evalAfter = parseRobots(after);
  const url = `${origin}/robots.txt`;
  const npmBefore = robotsParser(url, before);
  const npmAfter = robotsParser(url, after);
  const tables = [npmRuleTable(npmBefore), npmRuleTable(npmAfter)];

  const evalClasses = classify(
    agents,
    (agent) => [evalGroup(evalBefore, agent), evalGroup(evalAfter, agent)],
    (rule) => rule.path,
  );
  const npmClasses = classify(
    agents,
    (agent) => [npmGroup(tables[0], agent), npmGroup(tables[1], agent)],
    (rule) => rule.pattern,
  );
  const cost = (classes: ParserClasses, forms: readonly string[]) => {
    const chars = forms.reduce((n, p) => n + p.length, 0);
    return classes.classes.reduce(
      (n, c) =>
        n +
        2 * (forms.length * COST.call + chars * COST.callChar) +
        forms.length * (c.rules * COST.pair + c.literal * COST.literal) +
        c.starred * COST.star * (chars + forms.length),
      0,
    );
  };
  const encoded = paths.map(encodePath);
  const work =
    cost(evalClasses, paths) +
    cost(npmClasses, encoded) +
    storedChars([evalBefore, evalAfter], tables) * COST.store;
  return {
    agents,
    paths,
    encoded,
    evalBefore,
    evalAfter,
    npmBefore,
    npmAfter,
    evalClasses,
    npmClasses,
    work,
  };
}

/**
 * The work units `nonAiAccessChanges` would spend on these two files. Throws
 * RobotsGuardTooLargeError when a file is outside the shape caps.
 */
export function estimateWork(before: string, after: string): number {
  assertWithinCaps('before', before);
  assertWithinCaps('after', after);
  return planGuard(before, after, 'https://example.com').work;
}

interface Diff {
  index: number;
  before: boolean;
  after: boolean;
}

/** The first paths (by index, at most MAX_REPORTED_CHANGES) where one class's verdict differs. */
function classDiffs(
  classes: ParserClasses,
  paths: readonly string[],
  allowed: (agent: string, path: string, index: number) => [boolean, boolean],
): Diff[][] {
  return classes.classes.map(({ agent }) => {
    const diffs: Diff[] = [];
    for (let index = 0; index < paths.length && diffs.length < MAX_REPORTED_CHANGES; index++) {
      const [before, after] = allowed(agent, paths[index], index);
      if (before !== after) diffs.push({ index, before, after });
    }
    return diffs;
  });
}

export function nonAiAccessChanges(before: string, after: string, origin: string): AccessChange[] {
  assertWithinCaps('before', before);
  assertWithinCaps('after', after);
  if (new URL(origin).origin !== origin) {
    throw new Error(`origin must be scheme and host only, got "${origin}"`);
  }
  const plan = planGuard(before, after, origin);
  if (plan.work > MAX_GUARD_WORK) {
    throw new RobotsGuardTooLargeError(`work ${plan.work} is over ${MAX_GUARD_WORK}`);
  }

  const { paths } = plan;
  const evalDiffs = classDiffs(plan.evalClasses, paths, (agent, path) => [
    isAllowed(plan.evalBefore, agent, path),
    isAllowed(plan.evalAfter, agent, path),
  ]);
  const { encoded } = plan;
  const npmDiffs = classDiffs(plan.npmClasses, paths, (agent, _path, i) => [
    npmAllowed(plan.npmBefore, origin, encoded[i], agent),
    npmAllowed(plan.npmAfter, origin, encoded[i], agent),
  ]);

  // Agent by agent, path by path, robotsEval before robots-parser.
  const changes: AccessChange[] = [];
  for (let i = 0; i < plan.agents.length && changes.length < MAX_REPORTED_CHANGES; i++) {
    const agent = plan.agents[i];
    const tagged = [
      ...evalDiffs[plan.evalClasses.ofAgent[i]].map((d) => ({
        d,
        parser: 'robotsEval' as const,
        n: 0,
      })),
      ...npmDiffs[plan.npmClasses.ofAgent[i]].map((d) => ({
        d,
        parser: 'robots-parser' as const,
        n: 1,
      })),
    ].sort((x, y) => x.d.index - y.d.index || x.n - y.n);
    for (const { d, parser } of tagged.slice(0, MAX_REPORTED_CHANGES - changes.length)) {
      changes.push({ agent, path: paths[d.index], parser, before: d.before, after: d.after });
    }
  }
  return changes;
}
