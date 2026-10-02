/**
 * Display-name to CMS-key aliases for help articles.
 *
 * Issue metrics are emitted by shared/fixChecklist.ts under human-readable
 * names ("HTTPS", "Site Map"). The help articles for those same checks were
 * published under slug keys ("crawl-https-security", "crawl-xml-sitemap"),
 * because the single-URL report's crawlability section addresses them that
 * way. The article exists and is good; the lookup simply misses, so the
 * Learn more button never renders on the corresponding domain issue.
 *
 * This map bridges the two. It is a lookup fix, not a content fix - every
 * target here is an already-published article, verified live.
 *
 * Only add an entry when the article genuinely covers the metric. An alias
 * pointing at an approximately-related article is worse than no button,
 * because the reader gets confident, specific advice about the wrong thing.
 */
export const HELP_KEY_ALIASES: Record<string, string> = {
  'AI Access Rules': 'crawl-bot-access-rules',
  'Extractable Content': 'crawl-extractable-content',
  Firewall: 'crawl-waf-bot-blocking',
  HTTPS: 'crawl-https-security',
  'Internal Links': 'crawl-internal-links',
  'Loading Speed': 'crawl-ttfb',
  'Meta Tag Restrictions': 'crawl-ai-meta-directives',
  'Page Size': 'crawl-html-payload-size',
  Paywall: 'crawl-paywall-detection',
  'Site Map': 'crawl-xml-sitemap',
};

/**
 * The CMS key to fetch for a metric. Returns the metric name unchanged when
 * no alias applies.
 *
 * Resolve ONLY at the CMS-fetch boundary. The metric name is also the key for
 * the local metricHelpContent fallback and for the drawer's "Your Result"
 * card, and both of those are keyed by display name - resolving them too
 * would break both.
 *
 * Uses Object.hasOwn because metric names are not a closed set: fixChecklist
 * emits some straight from model output, and a metric named "constructor"
 * would otherwise resolve through the prototype chain.
 */
export function resolveHelpKey(metricKey: string): string {
  return Object.hasOwn(HELP_KEY_ALIASES, metricKey) ? HELP_KEY_ALIASES[metricKey] : metricKey;
}
