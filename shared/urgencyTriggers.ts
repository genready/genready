import { AI_SEARCH_BOTS } from './siteChecks';
import { firewallCheckView, type FirewallCheckData } from './firewallCheck';
import type { ChecklistItem } from './fixChecklist';

export type UrgencyTrigger =
  | { key: 'robots'; blocked: string[]; total: number }
  | { key: 'firewall' }
  | { key: 'jsGap'; missingPercent: number }
  | { key: 'issues'; count: number };

/** Problems with their own trigger line. The issue count leaves them out. */
const COVERED_METRICS = new Set(['AI Access Rules', 'Firewall', 'JavaScript Rendering Gap']);

const JS_GAP_THRESHOLD = 30;

const SEARCH_BOT_NAMES: ReadonlySet<string> = new Set(AI_SEARCH_BOTS);

export interface UrgencyInput {
  crawlability: {
    robotsAnalysis?: { blockedGenerativeAgents?: string[] };
    wafAnalysis?: unknown;
    botRefusal?: { status: number } | null;
  } | null;
  jsMissingPercent: number | null | undefined;
  checklist: ChecklistItem[];
}

/**
 * The reasons to show an anonymous reader of a free report that this page has
 * problems worth fixing. Order is the order the panel lists them in.
 */
export function urgencyTriggers(input: UrgencyInput): UrgencyTrigger[] {
  const triggers: UrgencyTrigger[] = [];
  const crawl = input.crawlability;

  // Old reports put training bots in this list too, which would read as
  // "8 of 6 search bots". Keep the search bots only.
  const blocked = (crawl?.robotsAnalysis?.blockedGenerativeAgents ?? []).filter((name) =>
    SEARCH_BOT_NAMES.has(name),
  );
  if (blocked.length > 0) {
    triggers.push({ key: 'robots', blocked, total: AI_SEARCH_BOTS.length });
  }

  if (crawl) {
    const view = firewallCheckView(
      (crawl.wafAnalysis as FirewallCheckData | null | undefined) ?? null,
      crawl.botRefusal ?? null,
    );
    if (view.claimsBlock) triggers.push({ key: 'firewall' });
  }

  if (input.jsMissingPercent != null) {
    const missingPercent = Math.round(input.jsMissingPercent);
    if (missingPercent >= JS_GAP_THRESHOLD) triggers.push({ key: 'jsGap', missingPercent });
  }

  const count = input.checklist.filter(
    (item) =>
      (item.severity === 'critical' || item.severity === 'high') &&
      !COVERED_METRICS.has(item.metric),
  ).length;
  if (count > 0) triggers.push({ key: 'issues', count });

  return triggers;
}
