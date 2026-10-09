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
 * Early refusal on the up-front estimate, in the units of `estimateWork`
 * (about 1 ns each). It is a cheap fast path only: the run time is bounded by
 * the in-run meter (METER, MAX_METERED_WORK), which counts every parser call
 * before it runs. See the task-4 report, fix rounds 4 and 5, before you
 * change it or a weight.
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

/** Probe paths, each with its encodePath form (encodePath is idempotent, so an encoded probe is its own form). */
function probeSet(before: string, after: string): Map<string, string> {
  const probes = new Map<string, string>();
  const addEncoded = (path: string) => {
    if (!probes.has(path)) probes.set(path, path);
  };
  for (const p of ['/', '/wp-admin/', '/wp-admin/admin-ajax.php', '/wp-content/uploads/x.jpg']) {
    addEncoded(p);
  }
  for (const value of [...ruleValues(before), ...ruleValues(after)]) {
    for (const p of concretePaths(value)) {
      for (const form of [p, p.endsWith('/') ? `${p}x` : `${p}/x`]) {
        // robotsEval reads the raw rule text, robots-parser reads the encoded URL.
        const encoded = encodePath(form);
        if (!probes.has(form)) probes.set(form, encoded);
        addEncoded(encoded);
        addEncoded(encodePath(parserForm(form)));
      }
    }
  }
  return probes;
}

export function probePaths(before: string, after: string): string[] {
  return [...probeSet(before, after).keys()];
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

/**
 * Cost weights of the up-front estimate, in units of about 1 ns (fix round 4
 * of the task-4 report). The estimate is only an early, cheap refusal; the
 * time bound rests on the in-run meter (METER below). Both matchers keep a
 * list of reachable positions in the path. Up to the first `*` of a rule the
 * list holds one position, so each rule character is one LITERAL step. From
 * the first `*` on, each rule character can cost one STAR step per path
 * character.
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

/**
 * Worst cost, in ns, measured for each meter item on the production host (2
 * cores, Node 22) with micro-benchmarks of the real parser calls: long CJK
 * %XX paths and short ASCII paths, robots-parser and robotsEval separately
 * (fix round 5 of the task-4 report has the raw numbers).
 */
export const METER_MEASURED_NS = {
  npmCall: 1400,
  npmChar: 2.5,
  npmEscape: 59,
  npmPair: 20,
  npmPairChar: 0.4,
  npmLiteral: 5.5,
  npmStar: 3,
  evalCall: 45,
  evalChar: 1.6,
  evalPair: 11,
  evalLiteral: 5.5,
  evalStar: 2.1,
} as const;

/**
 * Weights of the in-run work meter, in units of 1 ns. Each weight is at
 * least 2x its METER_MEASURED_NS value (a test checks it). The meter charges
 * every parser call BEFORE it runs, so the sum is an upper bound of the time
 * spent in the parsers.
 */
export const METER: Readonly<Record<keyof typeof METER_MEASURED_NS, number>> = {
  /** robots-parser: fixed cost of one `_getRule` call (URL parse, lookup). */
  npmCall: 3000,
  /** robots-parser: each URL, path or agent character (URL parse, lower case). */
  npmChar: 5,
  /** robots-parser: each `%` or `'` (urlEncodeToUpper callback, `'` to `%27` in a query). */
  npmEscape: 120,
  /** robots-parser: one rule tried against one path. */
  npmPair: 40,
  /** robots-parser: `new Array(path.length + 1)` in matches(), per path character and rule. */
  npmPairChar: 1,
  /** robots-parser: one rule character before the first `*` (one reachable position). */
  npmLiteral: 12,
  /** robots-parser: one rule character from the first `*` on, per path position. */
  npmStar: 6,
  /** robotsEval: fixed cost of one isAllowed call. */
  evalCall: 100,
  /** robotsEval: each agent character (lower case). */
  evalChar: 4,
  /** robotsEval: one rule tried against one path. */
  evalPair: 25,
  /** robotsEval: one rule character before the first `*`. */
  evalLiteral: 12,
  /** robotsEval: one rule character from the first `*` on, per path position. */
  evalStar: 5,
};

/**
 * Limit of the in-run meter, in METER units (1 ns, with the 2x margin in each
 * weight). Over it the guard throws RobotsGuardTooLargeError at once, before
 * the next parser call. This limit, not MAX_GUARD_WORK, bounds the run time:
 * at most about 0.6 s of parser work plus at most about 0.15 s of parsing and
 * planning on the 2-core production host.
 */
export const MAX_METERED_WORK = 1_200_000_000;

/** Size of one selected group, as the meter charges it. */
export interface GroupStats {
  rules: number;
  /** Rule characters before the first `*`. */
  literal: number;
  /** Rule characters from the first `*` on. */
  starred: number;
}

/**
 * Meter charge of one robots-parser `_getRule` call. `pathLength` is the
 * length of the path robots-parser matches (URL parsing turns each `'` of a
 * query into `%27`), `escapes` the count of `%` and `'` in it, `otherChars`
 * the origin and agent characters.
 */
export function npmCallCharge(
  pathLength: number,
  escapes: number,
  otherChars: number,
  group: GroupStats,
): number {
  return (
    METER.npmCall +
    (pathLength + otherChars) * METER.npmChar +
    escapes * METER.npmEscape +
    group.rules * (METER.npmPair + (pathLength + 1) * METER.npmPairChar) +
    group.literal * METER.npmLiteral +
    group.starred * (pathLength + 1) * METER.npmStar
  );
}

/** Meter charge of one robotsEval isAllowed call. */
export function evalCallCharge(pathLength: number, agentChars: number, group: GroupStats): number {
  return (
    METER.evalCall +
    agentChars * METER.evalChar +
    group.rules * METER.evalPair +
    group.literal * METER.evalLiteral +
    group.starred * (pathLength + 1) * METER.evalStar
  );
}

/** Counts every parser call's charge and refuses once the sum is over the limit. */
class WorkMeter {
  used = 0;
  constructor(private readonly limit: number) {}
  charge(units: number): void {
    this.used += units;
    if (this.used > this.limit) {
      throw new RobotsGuardTooLargeError(`metered work is over ${this.limit}`);
    }
  }
}

/** Upper bounds of what robots-parser matches for one encoded probe (see npmCallCharge). */
function npmProbeSize(encodedPath: string): { length: number; escapes: number } {
  let percents = 0;
  let quotes = 0;
  for (let i = 0; i < encodedPath.length; i++) {
    const code = encodedPath.charCodeAt(i);
    if (code === 37) percents++;
    else if (code === 39) quotes++;
  }
  return { length: encodedPath.length + 2 * quotes, escapes: percents + quotes };
}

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
/** robots-parser 3.0.1 `_getRule`: the deciding rule, null for none, undefined for a skipped URL. */
type NpmGetRule = (url: string, agent: string) => NpmRule | null | undefined;

interface NpmInternals {
  table: NpmRuleTable;
  getRule: NpmGetRule;
}

/**
 * The rule table (`_rules`) and rule lookup (`_getRule`) of robots-parser
 * 3.0.1 (pinned exactly in package.json). The guard reads the parser's own
 * groups, with rules in the encoded form it matches, and asks `_getRule` for
 * the deciding rule so it can check that rule is in the group it charged
 * for. If a future version changes these, the guard refuses (fail closed).
 */
function npmInternals(parser: NpmRobots): NpmInternals {
  const raw = parser as unknown as { _rules?: unknown; _getRule?: unknown };
  const { _rules: table, _getRule: getRule } = raw;
  if (typeof table !== 'object' || table === null || typeof getRule !== 'function') {
    throw new RobotsGuardTooLargeError('robots-parser internals are not readable');
  }
  return {
    table: table as NpmRuleTable,
    getRule: (url, agent) => (getRule as NpmGetRule).call(parser, url, agent),
  };
}

/** The rules robots-parser applies to `agent`, as its `_getRule` selects them. */
function npmGroup(table: NpmRuleTable, agent: string): NpmRule[] {
  const rules = table[npmAgentKey(agent)] || table['*'] || [];
  if (!Array.isArray(rules)) {
    throw new RobotsGuardTooLargeError('robots-parser rule table has an unknown shape');
  }
  return rules;
}

/**
 * The group the guard selects for `agent` in a robots-parser instance, and
 * the rule robots-parser itself applies to `url`. Tests use it to prove the
 * two agree.
 */
export function npmGroupCheck(
  parser: NpmRobots,
  agent: string,
  url: string,
): { group: readonly unknown[]; rule: unknown } {
  const { table, getRule } = npmInternals(parser);
  return { group: npmGroup(table, agent), rule: getRule(url, agent) };
}

/**
 * The verdict of robots-parser for one URL. The deciding rule must be in the
 * group the guard selected (and charged for); otherwise the parser's group
 * choice changed and the guard refuses.
 */
function npmAllowed(
  getRule: NpmGetRule,
  url: string,
  agent: string,
  group: ReadonlySet<NpmRule>,
): boolean {
  const rule = getRule(url, agent);
  // undefined means robots-parser skipped the URL (other origin or invalid).
  // Treating that as "allowed" on both sides would hide a real change.
  if (rule === undefined) {
    throw new Error(`robots-parser could not evaluate ${url} for ${agent}`);
  }
  if (rule === null) return true;
  if (!group.has(rule)) {
    throw new RobotsGuardTooLargeError(
      'robots-parser applied a rule outside the group the guard selected',
    );
  }
  return rule.allow === true;
}

interface EvalRule {
  path: string;
  allow: boolean;
}

/** The rules robotsEval applies to `agent`, as its `isAllowed` selects them. */
function evalGroup(rules: RobotsRules, agent: string): EvalRule[] {
  return rules.groups.get(agent.toLowerCase()) ?? rules.groups.get('*') ?? [];
}

/**
 * Agents whose selected group has the same content, before and after, get
 * the same verdict for every path in that parser. Each class is evaluated
 * once, so the 12 fixed agents that fall back to `*` cost one evaluation, and
 * so do 100 user-agent lines that share one group.
 */
interface AgentClass<Rule> {
  agent: string;
  /** The selected group in the before and the after file. */
  groups: [readonly Rule[], readonly Rule[]];
  stats: [GroupStats, GroupStats];
}

interface ParserClasses<Rule> {
  /** Class index of each watched agent, in agent order. */
  ofAgent: number[];
  classes: AgentClass<Rule>[];
}

function groupStats(texts: readonly string[]): GroupStats {
  let literal = 0;
  let starred = 0;
  for (const text of texts) {
    const star = text.indexOf('*');
    literal += star < 0 ? text.length : star;
    starred += star < 0 ? 0 : text.length - star;
  }
  return { rules: texts.length, literal, starred };
}

function classify<Rule extends { allow: boolean }>(
  agents: readonly string[],
  groupOf: (agent: string) => [readonly Rule[], readonly Rule[]],
  textOf: (rule: Rule) => string,
): ParserClasses<Rule> {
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
  const classes: AgentClass<Rule>[] = [];
  const ofAgent = agents.map((agent) => {
    const groups = groupOf(agent);
    const key = `${groupKey(groups[0])}\n${groupKey(groups[1])}`;
    let index = indexOfKey.get(key);
    if (index === undefined) {
      index = classes.length;
      indexOfKey.set(key, index);
      classes.push({
        agent,
        groups,
        stats: [groupStats(groups[0].map(textOf)), groupStats(groups[1].map(textOf))],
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
  npm: [NpmInternals, NpmInternals];
  evalClasses: ParserClasses<EvalRule>;
  npmClasses: ParserClasses<NpmRule>;
  work: number;
}

/**
 * Up-front estimate, an early refusal in COST units. For each parser and
 * each class of agents, over all probes P (in that parser's form;
 * robots-parser matches the encoded forms) and both files:
 *   2 x (|P| x call + chars(P) x callChar)
 *   + |P| x (rules x pair + literal x literal)
 *   + starred x star x (chars(P) + |P|)
 * The total is the sum over both parsers and every class, plus `store` for
 * each character of every stored rule copy (parse and set-up cost).
 */
function planGuard(before: string, after: string, origin: string): GuardPlan {
  const probes = probeSet(before, after);
  const paths = [...probes.keys()];
  const encoded = [...probes.values()];
  const agents = watchedAgents(before, after);
  const evalBefore = parseRobots(before);
  const evalAfter = parseRobots(after);
  const url = `${origin}/robots.txt`;
  const npm: [NpmInternals, NpmInternals] = [
    npmInternals(robotsParser(url, before)),
    npmInternals(robotsParser(url, after)),
  ];

  const evalClasses = classify(
    agents,
    (agent) => [evalGroup(evalBefore, agent), evalGroup(evalAfter, agent)],
    (rule) => rule.path,
  );
  const npmClasses = classify(
    agents,
    (agent) => [npmGroup(npm[0].table, agent), npmGroup(npm[1].table, agent)],
    (rule) => rule.pattern,
  );
  const cost = <R>(classes: ParserClasses<R>, forms: readonly string[]) => {
    const chars = forms.reduce((n, p) => n + p.length, 0);
    return classes.classes.reduce((n, { stats: [b, a] }) => {
      const rules = b.rules + a.rules;
      const literal = b.literal + a.literal;
      const starred = b.starred + a.starred;
      return (
        n +
        2 * (forms.length * COST.call + chars * COST.callChar) +
        forms.length * (rules * COST.pair + literal * COST.literal) +
        starred * COST.star * (chars + forms.length)
      );
    }, 0);
  };
  const work =
    cost(evalClasses, paths) +
    cost(npmClasses, encoded) +
    storedChars([evalBefore, evalAfter], [npm[0].table, npm[1].table]) * COST.store;
  return { agents, paths, encoded, evalBefore, evalAfter, npm, evalClasses, npmClasses, work };
}

/**
 * The estimate units `nonAiAccessChanges` would spend on these two files.
 * Throws RobotsGuardTooLargeError when a file is outside the shape caps.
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
function classDiffs<Rule>(
  classes: ParserClasses<Rule>,
  count: number,
  allowed: (cls: AgentClass<Rule>, index: number, file: 0 | 1) => boolean,
): Diff[][] {
  return classes.classes.map((cls) => {
    const diffs: Diff[] = [];
    for (let index = 0; index < count && diffs.length < MAX_REPORTED_CHANGES; index++) {
      const before = allowed(cls, index, 0);
      const after = allowed(cls, index, 1);
      if (before !== after) diffs.push({ index, before, after });
    }
    return diffs;
  });
}

export interface GuardLimits {
  /** Early refusal on the up-front estimate (COST units). */
  maxEstimate: number;
  /** The in-run meter limit (METER units). */
  maxMetered: number;
}

export interface GuardRun {
  changes: AccessChange[];
  /** Meter units charged in this run. */
  metered: number;
}

/**
 * nonAiAccessChanges with explicit limits and the metered work. Production
 * code calls nonAiAccessChanges; tests use this to switch the estimate off
 * and show the meter alone bounds the run.
 */
export function nonAiAccessChangesWithLimits(
  before: string,
  after: string,
  origin: string,
  limits: GuardLimits = { maxEstimate: MAX_GUARD_WORK, maxMetered: MAX_METERED_WORK },
): GuardRun {
  assertWithinCaps('before', before);
  assertWithinCaps('after', after);
  if (new URL(origin).origin !== origin) {
    throw new Error(`origin must be scheme and host only, got "${origin}"`);
  }
  const plan = planGuard(before, after, origin);
  if (plan.work > limits.maxEstimate) {
    throw new RobotsGuardTooLargeError(`work ${plan.work} is over ${limits.maxEstimate}`);
  }
  const meter = new WorkMeter(limits.maxMetered);

  const { paths, encoded } = plan;
  const evalFiles = [plan.evalBefore, plan.evalAfter];
  const evalDiffs = classDiffs(plan.evalClasses, paths.length, (cls, i, file) => {
    meter.charge(evalCallCharge(paths[i].length, cls.agent.length, cls.stats[file]));
    return isAllowed(evalFiles[file], cls.agent, paths[i]);
  });

  const urls = encoded.map((p) => `${origin}${p}`);
  const sizes = encoded.map(npmProbeSize);
  const sets = new Map<readonly NpmRule[], ReadonlySet<NpmRule>>();
  const setOf = (group: readonly NpmRule[]) => {
    let set = sets.get(group);
    if (!set) {
      set = new Set(group);
      sets.set(group, set);
    }
    return set;
  };
  const npmDiffs = classDiffs(plan.npmClasses, paths.length, (cls, i, file) => {
    const { length, escapes } = sizes[i];
    meter.charge(npmCallCharge(length, escapes, origin.length + cls.agent.length, cls.stats[file]));
    return npmAllowed(plan.npm[file].getRule, urls[i], cls.agent, setOf(cls.groups[file]));
  });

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
  return { changes, metered: meter.used };
}

export function nonAiAccessChanges(before: string, after: string, origin: string): AccessChange[] {
  return nonAiAccessChangesWithLimits(before, after, origin).changes;
}
