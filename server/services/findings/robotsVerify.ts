/**
 * Verifies the robots.txt finding: may each bot read each page of it now?
 *
 * One robots.txt answers for all paths of its host, so all pages are checked
 * for one request. A site finding covers every page of its run and every bot
 * that the site check looks at, so "verified" means that the next run does not
 * show it again. The work has the limits of the scan (blockedBots).
 */
import type { Finding } from '@shared/findings/contract';
import { AI_BOTS } from '@shared/siteChecks';
import { RobotsLimitError, blockedBots, parseRobots } from '../siteChecks/robotsEval';
import { outcome, unavailable, type AssertionOutcome, type TextResource } from './assertions';

export const AI_ACCESS_RULE = 'crawl.robots.ai_blocked';

export interface RobotsQuestion {
  bots: readonly string[];
  /** Path and query, as crawlers match them, by the origin that serves the file. */
  pathsByOrigin: ReadonlyMap<string, string[]>;
}

/** Null when this is not a robots.txt finding, or when no page of it is known. */
export function robotsQuestion(
  finding: Finding,
  sitePages: readonly string[] = [],
): RobotsQuestion | null {
  if (finding.ruleId !== AI_ACCESS_RULE) return null;
  const isPage = finding.scope.level === 'page';
  const pathsByOrigin = new Map<string, string[]>();
  for (const page of new Set([...finding.scope.urls, ...(isPage ? [] : sitePages)])) {
    if (!URL.canParse(page)) continue;
    const { origin, pathname, search } = new URL(page);
    pathsByOrigin.set(origin, [...(pathsByOrigin.get(origin) ?? []), pathname + search]);
  }
  if (pathsByOrigin.size === 0) return null;
  const assertions = finding.verify.mode === 'assert' ? finding.verify.assertions : [];
  const named = assertions.flatMap((a) => (a.check === 'robots_allows' ? [a.bot] : []));
  return { bots: isPage ? [...new Set(named)] : AI_BOTS, pathsByOrigin };
}

/** The checks of one finding. `files` has the answer of each origin, when there is one. */
export async function checkRobots(
  question: RobotsQuestion,
  files: ReadonlyMap<string, TextResource>,
): Promise<AssertionOutcome[]> {
  const { bots, pathsByOrigin } = question;
  const checks: AssertionOutcome[] = [];
  for (const [origin, paths] of pathsByOrigin) {
    const name = pathsByOrigin.size > 1 ? `${origin}/robots.txt` : 'robots.txt';
    checks.push(...(await checkFile(name, files.get(origin), bots, paths)));
  }
  return checks;
}

async function checkFile(
  name: string,
  file: TextResource | undefined,
  bots: readonly string[],
  paths: string[],
): Promise<AssertionOutcome[]> {
  const check = 'robots_allows';
  // The same rule as fetchRobotsTxt, which the scan uses: a server error, a
  // rate limit or bot protection is no answer, and any other 4xx is "no file".
  if (file?.botProtection) return [unavailable(check, `${name}: bot protection answered instead`)];
  if (!file || file.status >= 500 || file.status === 429) return [unavailable(check, name)];
  if (file.status >= 400) return [outcome(check, true, `No ${name}, so nothing is blocked.`)];

  let blocked: string[][];
  try {
    blocked = await blockedBots(parseRobots(file.text), bots, paths);
  } catch (error) {
    if (!(error instanceof RobotsLimitError)) throw error;
    const detail = `Could not check ${name}: its rules take too long to check, so this check is unproven.`;
    return [outcome(check, false, detail)];
  }
  return bots.map((bot) => {
    const failing = paths.filter((_, i) => blocked[i].includes(bot));
    const where = failing[0] ?? paths[0];
    if (paths.length === 1) {
      const verb = failing.length > 0 ? 'still blocks' : 'allows';
      return outcome(check, failing.length === 0, `${name} ${verb} ${bot} on ${where}.`);
    }
    return failing.length === 0
      ? outcome(check, true, `${name} allows ${bot} on all ${paths.length} pages.`)
      : outcome(
          check,
          false,
          `${name} still blocks ${bot} on ${failing.length} of ${paths.length} pages, for example ${where}.`,
        );
  });
}
