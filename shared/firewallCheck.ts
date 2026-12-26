import { crawlerName } from './crawlerName';
import { AI_SEARCH_BOTS } from './siteChecks';

/**
 * How a report words the firewall check (wafAnalysis).
 *
 * The check sends AI crawler names from our own server. A site that verifies
 * crawlers by their network refuses that to stop impostors, so a refusal
 * cannot prove a block. Results with `verified: false` are worded as something
 * to check. Reports from before 2026-11-16 have no `verified` field and read a
 * refusal as a block; they keep their wording.
 */
export interface FirewallCheckData {
  status: 'Pass' | 'Warn' | 'Fail';
  message: string;
  blockedUserAgents?: string[];
  unverifiedUserAgents?: string[];
  verified?: boolean;
}

export interface FirewallCheckView {
  /** Short value for the metric row. */
  label: 'No blocks' | 'Blocks detected' | 'Blocking detected' | 'Check needed' | 'Not verified';
  /** The sentence under "What we found". */
  text: string;
  /** Heading for the list of names, or null when there is none to list. */
  namesLabel: 'Blocked bots' | 'Refused names' | null;
  /** True only when the report states that crawlers are blocked. */
  claimsBlock: boolean;
  recommendation: string | null;
}

/**
 * Every firewall advice ends with this. A rule that lets a bot pass by its user
 * agent lets every scanner pass that sends the same name.
 */
export const VERIFIED_BOTS_ONLY =
  'Let a bot pass only if your firewall or CDN has verified it, or if its IP address is on the list that its company publishes. Never let a bot pass by its name alone: anybody can send that name.';

/** What to do about refused names. Shared with the fix checklist. */
export const REFUSED_NAMES_FIX = `Sites often refuse a crawler name that does not come from the crawler's own network, so the real crawler may still get through. Open the AI bot settings of your firewall or CDN and check that they do not block these crawlers. ${VERIFIED_BOTS_ONLY}`;

/** What to do when the site refused our own crawler. Shared with the fix checklist. */
export const BOT_REFUSAL_FIX = `A crawler that your site does not know gets no page. Open the bot settings of your firewall or CDN and choose which AI crawlers can reach you. ${VERIFIED_BOTS_ONLY}`;

/** What to do when an older report says that a firewall blocks AI bots. */
export const FIREWALL_BLOCK_FIX = `Check that your firewall does not block the AI search bots: ${AI_SEARCH_BOTS.join(', ')}. ${VERIFIED_BOTS_ONLY} Blocking training bots such as GPTBot is your choice.`;

export function firewallCheckView(
  waf: FirewallCheckData | null | undefined,
  botRefusal?: { status: number } | null,
): FirewallCheckView {
  // Our own crawler was turned away while a browser name got the page. That
  // is measured, not inferred, so it is stated as a block.
  if (botRefusal) {
    return {
      label: 'Blocking detected',
      text: `This site refused our crawler, ${crawlerName()}, with HTTP ${botRefusal.status}, and served the same page to a browser name.`,
      namesLabel: null,
      claimsBlock: true,
      recommendation: `${BOT_REFUSAL_FIX} The content scores in this report come from the page a browser gets, not from what a crawler gets.`,
    };
  }
  if (!waf) {
    return {
      label: 'No blocks',
      text: 'No WAF or bot blocking detected.',
      namesLabel: null,
      claimsBlock: false,
      recommendation: null,
    };
  }
  const refused = waf.blockedUserAgents ?? [];

  if (waf.verified === false) {
    if (refused.length > 0) {
      return {
        label: 'Check needed',
        text: waf.message,
        namesLabel: 'Refused names',
        claimsBlock: false,
        recommendation: REFUSED_NAMES_FIX,
      };
    }
    return {
      label: waf.status === 'Pass' ? 'No blocks' : 'Not verified',
      text: waf.message,
      namesLabel: null,
      claimsBlock: false,
      recommendation: null,
    };
  }

  // Reports from before the check was reworded.
  if (waf.status === 'Pass') {
    return {
      label: 'No blocks',
      text: 'No WAF or bot blocking detected - AI crawlers can reach your content.',
      namesLabel: null,
      claimsBlock: false,
      recommendation: null,
    };
  }
  return {
    label: 'Blocks detected',
    text: waf.message,
    namesLabel: refused.length > 0 ? 'Blocked bots' : null,
    claimsBlock: true,
    recommendation: null,
  };
}

/**
 * Does the site access map count this page as blocked by a firewall? Only
 * when the block was measured: the site refused our own crawler and served a
 * browser name. A report from before 2026-11-16 that failed the old check
 * keeps counting, as it did. Names sent from our server never count.
 */
export function pageBlockedByFirewall(
  crawl:
    | { wafAnalysis?: Pick<FirewallCheckData, 'status' | 'message'> | null; botRefusal?: unknown }
    | null
    | undefined,
): boolean {
  if (!crawl) return false;
  return Boolean(crawl.botRefusal) || crawl.wafAnalysis?.status === 'Fail';
}
