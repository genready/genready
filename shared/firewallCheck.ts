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
  label: 'No blocks' | 'Blocks detected' | 'Check needed' | 'Not verified';
  /** The sentence under "What we found". */
  text: string;
  /** Heading for the list of names, or null when there is none to list. */
  namesLabel: 'Blocked bots' | 'Refused names' | null;
  /** True only when the report states that crawlers are blocked. */
  claimsBlock: boolean;
  recommendation: string | null;
}

/** What to do about refused names. Shared with the fix checklist. */
export const REFUSED_NAMES_FIX =
  "Sites often refuse a crawler name that does not come from the crawler's own network, so the real crawler may still get through. Open the AI bot settings of your firewall or CDN and confirm that these crawlers are allowed.";

export function firewallCheckView(waf: FirewallCheckData | null | undefined): FirewallCheckView {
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
