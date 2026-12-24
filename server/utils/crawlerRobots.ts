/**
 * What a site's robots.txt lets our own site crawler do.
 *
 * robots-parser cuts a name at its first `/` before it looks for a group, so
 * the full User-Agent header ("Mozilla/5.0 (compatible; GenReadyBot ...")
 * reads as "mozilla" and never finds a group for GenReadyBot. Always ask with
 * the short names in ROBOTS_TOKENS. A name without its own group gets the
 * rules for `*`.
 */
import robotsParser from 'robots-parser';
import { ROBOTS_TOKENS } from './crawlerIdentity';
import { splitRobotsLines } from '../services/siteChecks/robotsEval';

const NAME = ROBOTS_TOKENS[0];

/** Shown to the user as the reason a site scan did not run. */
export const ROBOTS_BLOCKED_MESSAGE = `This site does not allow ${NAME} in its robots.txt, so we did not scan it. If this is your site, allow ${NAME} in robots.txt and scan again.`;

/** The same, when only the pages of the sitemap are blocked and the homepage gave us nothing. */
export const SITEMAP_BLOCKED_MESSAGE = `This site does not allow ${NAME} to read the pages of its sitemap, and we could not read the homepage, so we did not scan it. If this is your site, allow ${NAME} in robots.txt and scan again.`;

/** When our own limits, and not the site's rules, left the pages out. */
export const ROBOTS_UNCHECKED_MESSAGE =
  "We could not check this site's robots.txt rules in time, so we did not scan it.";

/**
 * Limits that keep one robots.txt check short, whatever the file holds. They
 * are far above what real files use. The first rules count, the rest are
 * ignored. The guard for generated files (robotsAccessGuard.ts) has stricter
 * limits, because it can refuse a file and this cannot.
 */
const MAX_RULES_PER_NAME = 20_000;
const MAX_WILDCARDS_PER_RULE = 20;
/** Longer URLs are left out, so a longer rule has nothing to match. */
const MAX_URL_LENGTH = 2_048;
const MAX_RULE_LENGTH = MAX_URL_LENGTH;
/**
 * The most steps for one URL: characters of wildcard rules times characters
 * of the path. A URL over the limit is left out: a page we cannot check is a
 * page we do not read. Normal files stay far below it.
 */
const MAX_MATCH_STEPS = 10_000_000;
/** Time for all checks of one discovery together. Waiting for the site does not count. */
const CHECK_BUDGET_MS = 10_000;
/** The longest that checks run before other work gets a turn. */
const MAX_TURN_MS = 50;

/** `unchecked`: our own limits left the page out, not a rule of the site. */
type Verdict = 'allowed' | 'blocked' | 'unchecked';

/**
 * The rules of one site for one discovery. Every list of that discovery uses
 * the same object, because it also holds their shared time budget.
 */
export interface CrawlerRobots {
  hostname: string;
  check(url: string): Verdict;
  /**
   * True when every one of our names may read the page. For one page only: a
   * list goes through filterAllowed, which gives other work its turns.
   */
  isAllowed(url: string): boolean;
  /** The largest delay any of our names gets, in seconds. 0 for none. */
  crawlDelaySeconds: number;
  usage: CheckUsage;
}

interface CheckUsage {
  remainingMs: number;
  /** Pages of the lists so far that a rule of the site disallows. */
  blocked: number;
  /** Pages of the lists so far that our own limits left out. */
  unchecked: number;
  /** When the event loop last had a turn, and the wait for the next one. */
  turnStartedAt: number;
  nextTurn: Promise<void> | null;
  budgetLogged: boolean;
}

interface OwnGroup {
  rules: string[];
  delay: string | null;
  /** Characters from the first wildcard to the end, over all rules. */
  wildcardChars: number;
}

/** A rule path in the form robots-parser stores, which can be longer. */
function storedForm(path: string): string {
  try {
    return encodeURI(path).replace(/%25/g, '%');
  } catch {
    return path;
  }
}

function addRule(group: OwnGroup, field: string, path: string): void {
  if (!path || group.rules.length >= MAX_RULES_PER_NAME) return;
  const stored = storedForm(path);
  if (stored.length > MAX_RULE_LENGTH) return;
  if (stored.split('*').length - 1 > MAX_WILDCARDS_PER_RULE) return;
  const wildcard = stored.indexOf('*');
  if (wildcard >= 0) group.wildcardChars += stored.length - wildcard;
  group.rules.push(`${field}: ${path}`);
}

/**
 * The groups for the given names, with the rules of groups for the same name
 * joined. robots-parser then sees only the names we ask for. Lines are read
 * exactly as robots-parser reads them.
 */
function ownGroups(robotsTxt: string, names: ReadonlySet<string>): Map<string, OwnGroup> {
  const groups = new Map<string, OwnGroup>();
  let current = new Set<string>();
  let lastWasName = false;

  for (const rawLine of splitRobotsLines(robotsTxt)) {
    const line = rawLine.split('#', 1)[0];
    const colon = line.indexOf(':');
    const field = line.slice(0, Math.max(0, colon)).trim().toLowerCase();
    if (!field) continue;
    const value = line.slice(colon + 1).trim();

    if (field === 'user-agent') {
      if (!lastWasName) current = new Set();
      lastWasName = true;
      const name = value.toLowerCase().split('/', 1)[0].trim();
      if (names.has(name)) current.add(name);
      continue;
    }
    lastWasName = false;
    if (field !== 'allow' && field !== 'disallow' && field !== 'crawl-delay') continue;

    for (const name of current) {
      const group = groups.get(name) ?? { rules: [], delay: null, wildcardChars: 0 };
      groups.set(name, group);
      if (field !== 'crawl-delay') addRule(group, field, value);
      else if (!Number.isNaN(Number(value))) group.delay = value;
    }
  }
  return groups;
}

/** The groups as a robots.txt. The empty Disallow keeps a group that has no rule left. */
function toRobotsTxt(groups: ReadonlyMap<string, OwnGroup>): string {
  return [...groups]
    .flatMap(([name, { rules, delay }]) => [
      `User-agent: ${name}`,
      'Disallow:',
      ...rules,
      ...(delay === null ? [] : [`Crawl-delay: ${delay}`]),
    ])
    .join('\n');
}

/** `robotsTxt` is null when the file is missing or could not be read: then all is allowed. */
export function crawlerRobots(
  hostname: string,
  robotsTxt: string | null,
  tokens: readonly string[] = ROBOTS_TOKENS,
  budgetMs: number = CHECK_BUDGET_MS,
): CrawlerRobots {
  const base = `https://${hostname}`;
  const names = tokens.map((token) => token.toLowerCase());
  const groups = ownGroups(robotsTxt ?? '', new Set([...names, '*']));
  const robots = robotsParser(`${base}/robots.txt`, toRobotsTxt(groups));
  const wildcardChars = names.reduce(
    (sum, name) => sum + ((groups.get(name) ?? groups.get('*'))?.wildcardChars ?? 0),
    0,
  );

  let limitLogged = false;
  function overLimit(reason: string): Verdict {
    if (!limitLogged) console.warn(`[robots] ${hostname}: a page is left out, ${reason}`);
    limitLogged = true;
    return 'unchecked';
  }

  function check(url: string): Verdict {
    const { hostname: host, pathname, search } = new URL(url);
    if (host !== hostname && host !== `www.${hostname}`) return 'allowed';
    // robots-parser has no answer for www or http when the file came from
    // the bare https host, which is the only file we read.
    const own = `${base}${pathname}${search}`;
    if (own.length > MAX_URL_LENGTH) return overLimit('its URL is too long');
    if (wildcardChars * (pathname.length + search.length) > MAX_MATCH_STEPS) {
      return overLimit('its rules take too many steps to check');
    }
    return names.every((name) => robots.isAllowed(own, name) !== false) ? 'allowed' : 'blocked';
  }

  return {
    hostname,
    check,
    isAllowed: (url) => check(url) === 'allowed',
    crawlDelaySeconds: Math.max(0, ...names.map((name) => robots.getCrawlDelay(name) ?? 0)),
    usage: {
      remainingMs: budgetMs,
      blocked: 0,
      unchecked: 0,
      turnStartedAt: Date.now(),
      nextTurn: null,
      budgetLogged: false,
    },
  };
}

/** Waits until other work had a turn. Lists that run side by side share the wait. */
function giveTurn(usage: CheckUsage): Promise<void> {
  usage.nextTurn ??= new Promise((resolve) => {
    setImmediate(() => {
      usage.turnStartedAt = Date.now();
      usage.nextTurn = null;
      resolve();
    });
  });
  return usage.nextTurn;
}

/**
 * The entries our crawler may read, at most `limit` of them. A list can be
 * long and a check slow, so this gives the event loop regular turns and stops
 * when the time budget of the discovery is used up. Pages it did not get to
 * are left out: we read only pages we have checked.
 */
export async function filterAllowed<T extends { url: string }>(
  entries: readonly T[],
  robots: CrawlerRobots,
  { limit = Number.POSITIVE_INFINITY }: { limit?: number } = {},
): Promise<T[]> {
  const { usage } = robots;
  const allowed: T[] = [];
  for (const [index, entry] of entries.entries()) {
    if (allowed.length >= limit) break;
    // Another list can use up the new turn first, so look again after the wait.
    while (Date.now() - usage.turnStartedAt >= MAX_TURN_MS) await giveTurn(usage);

    if (usage.remainingMs <= 0) {
      usage.unchecked += entries.length - index;
      if (!usage.budgetLogged) {
        console.warn(`[robots] ${robots.hostname}: no time left for checks, other pages left out`);
      }
      usage.budgetLogged = true;
      break;
    }
    const start = performance.now();
    const verdict = robots.check(entry.url);
    usage.remainingMs -= performance.now() - start;

    if (verdict === 'allowed') allowed.push(entry);
    else usage[verdict] += 1;
  }
  return allowed;
}
