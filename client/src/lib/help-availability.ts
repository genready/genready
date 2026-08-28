import { resolveHelpKey } from '@/lib/help-aliases';

/**
 * Which metric keys have help content behind them.
 *
 * Two sources: the CMS (GET /api/help/keys) and the local metricHelpContent
 * fallback map. The union decides whether a Learn more control renders at all,
 * so a key absent from both means no button rather than a button that opens an
 * empty drawer.
 *
 * `cmsKeys` is undefined while the request is in flight or after it failed. In
 * that state the union degrades to the local map, which is the behaviour the
 * report had before this endpoint existed - never to an empty set, which would
 * hide every button on a transient network error.
 */
export function buildHelpKeySet(cmsKeys: string[] | undefined, localKeys: string[]): Set<string> {
  const keys = new Set<string>(localKeys);
  for (const key of cmsKeys ?? []) keys.add(key);
  return keys;
}

/**
 * Exact membership. Metric names are emitted verbatim by shared/fixChecklist.ts
 * and used verbatim as CMS metric_key values, so matching must not normalise
 * casing or punctuation - a near-miss should surface as a missing article in
 * the audit script, not silently resolve to the wrong one.
 */
export function hasHelpFor(keys: Set<string>, metricKey: string): boolean {
  return keys.has(metricKey) || keys.has(resolveHelpKey(metricKey));
}
