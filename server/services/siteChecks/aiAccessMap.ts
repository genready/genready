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
  pages: Array<{ url: string }>;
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
  if (!input.robotsTxt) {
    return { status: 'pass', robotsFound: false, bots: [], totalBlockedPages: 0 };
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
    status: blockedAnywhere.size > 0 ? 'fail' : 'pass',
    robotsFound: true,
    bots,
    totalBlockedPages: blockedAnywhere.size,
  };
}
