import { nextTurn, turnIsOver } from '../../utils/eventLoopTurns';
import { RobotsLimitError, blockedBots, parseRobots } from './robotsEval';
import {
  AI_BOTS,
  isTrainingBot,
  type AiAccessMapResult,
  type BotAccess,
  type CheckError,
} from '@shared/siteChecks';

export { AI_BOTS };

export interface AiAccessMapInput {
  robotsTxt: string | null;
  /** The file could not be read, so we do not know who is blocked. */
  robotsUnread?: boolean;
  /**
   * `wafBlocked` comes from each page's crawlability analysis
   * (`wafAnalysis.status === 'Fail'`, the signal that caps that page's
   * crawlability score at 10). Absent on pages whose report predates the
   * field, which reads as "not blocked".
   */
  pages: Array<{ url: string; wafBlocked?: boolean }>;
}

/** Path and query: crawlers match robots.txt rules against both. */
function pathOf(url: string): string {
  try {
    const u = new URL(url);
    return (u.pathname || '/') + u.search;
  } catch {
    return '/';
  }
}

function sectionOf(path: string): string {
  const seg = path.split('?')[0].split('/').filter(Boolean)[0];
  return seg ? `/${seg}` : '/';
}

/** No answer about robots.txt. What the firewall did is known all the same. */
function noAnswer(firewallBlockedPages: number): CheckError {
  return { status: 'error', ...(firewallBlockedPages > 0 ? { firewallBlockedPages } : {}) };
}

export async function computeAiAccessMap(
  input: AiAccessMapInput,
): Promise<AiAccessMapResult | CheckError> {
  // A firewall block outranks anything robots.txt says: it stops the crawler
  // at the edge, before robots.txt is read. Counting it here keeps this check
  // aligned with the crawlability score, which caps such a page at 10.
  const firewallBlockedPages = input.pages.filter((p) => p.wafBlocked).length;

  if (input.robotsUnread) return noAnswer(firewallBlockedPages);
  if (!input.robotsTxt) {
    return {
      status: firewallBlockedPages > 0 ? 'fail' : 'pass',
      robotsFound: false,
      bots: [],
      totalBlockedPages: 0,
      firewallBlockedPages,
    };
  }

  const paths = input.pages.map((p) => pathOf(p.url));
  let blockedByPage: string[][];
  try {
    while (turnIsOver()) await nextTurn();
    blockedByPage = await blockedBots(parseRobots(input.robotsTxt), AI_BOTS, paths);
  } catch (error) {
    if (!(error instanceof RobotsLimitError)) throw error;
    console.warn(`[site-checks] AI access: ${error.message}`);
    return noAnswer(firewallBlockedPages);
  }
  const blockedAnywhere = new Set<number>();
  const blockedForSearch = new Set<number>();
  const bots: BotAccess[] = [];

  for (const bot of AI_BOTS) {
    const blockedBySection = new Map<string, number>();
    let blockedCount = 0;
    paths.forEach((path, i) => {
      if (!blockedByPage[i].includes(bot)) return;
      blockedCount++;
      blockedAnywhere.add(i);
      if (!isTrainingBot(bot)) blockedForSearch.add(i);
      const section = sectionOf(path);
      blockedBySection.set(section, (blockedBySection.get(section) ?? 0) + 1);
    });
    if (blockedCount === 0) continue;
    const blockedSections = Array.from(blockedBySection.entries())
      .map(([section, affectedPages]) => ({ section, affectedPages }))
      .sort((a, b) => b.affectedPages - a.affectedPages);
    bots.push({ bot, fullyBlocked: blockedCount === paths.length, blockedSections });
  }

  return {
    // A block of training crawlers is a choice of the owner, and no failure.
    status: blockedForSearch.size > 0 || firewallBlockedPages > 0 ? 'fail' : 'pass',
    robotsFound: true,
    bots,
    totalBlockedPages: blockedAnywhere.size,
    searchBlockedPages: blockedForSearch.size,
    firewallBlockedPages,
  };
}
