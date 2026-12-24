import { blockedBots, parseRobots } from './robotsEval';
import { AI_BOTS, type AiAccessMapResult, type BotAccess } from '@shared/siteChecks';

export { AI_BOTS };

export interface AiAccessMapInput {
  robotsTxt: string | null;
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

/** Throws RobotsLimitError when the rules take too long: then we do not know who is blocked. */
export async function computeAiAccessMap(input: AiAccessMapInput): Promise<AiAccessMapResult> {
  // A firewall block outranks anything robots.txt says: it stops the crawler
  // at the edge, before robots.txt is read. Counting it here keeps this check
  // aligned with the crawlability score, which caps such a page at 10.
  const firewallBlockedPages = input.pages.filter((p) => p.wafBlocked).length;

  if (!input.robotsTxt) {
    return {
      status: firewallBlockedPages > 0 ? 'fail' : 'pass',
      robotsFound: false,
      bots: [],
      totalBlockedPages: 0,
      firewallBlockedPages,
    };
  }

  const rules = parseRobots(input.robotsTxt);
  const paths = input.pages.map((p) => pathOf(p.url));
  const blockedByPage = await blockedBots(rules, AI_BOTS, paths);
  const blockedAnywhere = new Set<number>();
  const bots: BotAccess[] = [];

  for (const bot of AI_BOTS) {
    const blockedBySection = new Map<string, number>();
    let blockedCount = 0;
    paths.forEach((path, i) => {
      if (!blockedByPage[i].includes(bot)) return;
      blockedCount++;
      blockedAnywhere.add(i);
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
    status: blockedAnywhere.size > 0 || firewallBlockedPages > 0 ? 'fail' : 'pass',
    robotsFound: true,
    bots,
    totalBlockedPages: blockedAnywhere.size,
    firewallBlockedPages,
  };
}
