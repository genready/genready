import { parseRobots, isAllowed } from './robotsEval';
import type { AiAccessMapResult, BotAccess } from '@shared/siteChecks';

export const AI_BOTS = [
  'GPTBot',
  'ChatGPT-User',
  'OAI-SearchBot',
  'ClaudeBot',
  'anthropic-ai',
  'PerplexityBot',
  'Google-Extended',
  'CCBot',
] as const;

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

function pathOf(url: string): string {
  try {
    return new URL(url).pathname || '/';
  } catch {
    return '/';
  }
}

function sectionOf(path: string): string {
  const seg = path.split('/').filter(Boolean)[0];
  return seg ? `/${seg}` : '/';
}

export function computeAiAccessMap(input: AiAccessMapInput): AiAccessMapResult {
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
  const blockedAnywhere = new Set<number>();
  const bots: BotAccess[] = [];

  for (const bot of AI_BOTS) {
    const blockedBySection = new Map<string, number>();
    let blockedCount = 0;
    paths.forEach((path, i) => {
      if (isAllowed(rules, bot, path)) return;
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
