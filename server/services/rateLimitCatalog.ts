/**
 * Plain names for the rows in api_rate_limits, for the admin reset card.
 * Every PgRateLimitStore writes `<prefix>:<key>`. The numbers are for display
 * only; the limiters keep their own. Keep them in sync with:
 *   wpscan-*, wpacct-*: server/services/wpOnboarding/limits.ts
 *   v1, ping:           server/routes/apiV1.ts
 *   merge:              server/routes/apiV1ArtifactMerge.ts
 *   live:               server/routes/apiV1Domains.ts
 */

export type RateLimitWindow = 'minute' | 'hour' | 'day';

export interface RateLimitDescription {
  prefix: string;
  /** The key without the prefix: a host, an IP address, a user ID. */
  subject: string;
  label: string;
  /** Null when the limit depends on the plan or the prefix is unknown. */
  max: number | null;
  window: RateLimitWindow | null;
}

interface CatalogEntry {
  label: string;
  max: number | null;
  window: RateLimitWindow;
}

const CATALOG: Record<string, CatalogEntry> = {
  'wpscan-host': { label: 'WordPress free scans per site', max: 3, window: 'day' },
  'wpscan-ip': { label: 'WordPress free scans per IP address', max: 30, window: 'day' },
  'wpscan-net': { label: 'WordPress free scans per IPv6 network', max: 60, window: 'day' },
  'wpscan-all': { label: 'WordPress free scans for all sites', max: 1000, window: 'day' },
  'wpscan-read': {
    label: 'WordPress scan status checks per IP address',
    max: 120,
    window: 'minute',
  },
  'wpacct-ip': { label: 'WordPress account requests per IP address', max: 5, window: 'day' },
  'wpacct-net': { label: 'WordPress account requests per IPv6 network', max: 10, window: 'day' },
  'wpacct-host': { label: 'WordPress account requests per site', max: 3, window: 'day' },
  v1: { label: 'API requests per key', max: null, window: 'minute' },
  ping: { label: 'API ping requests per IP address', max: 120, window: 'minute' },
  merge: { label: 'File merges per user', max: 30, window: 'hour' },
  live: { label: 'Live checks per user and domain', max: 30, window: 'hour' },
};

/**
 * The merge and live limiters put their own prefix in the key too, so their
 * rows read `merge:merge:<userId>` and `live:live:<userId>:<domainId>`.
 */
const REPEATED_PREFIX = new Set(['merge', 'live']);

export function describeRateLimitKey(key: string): RateLimitDescription {
  const colon = key.indexOf(':');
  if (colon <= 0) {
    return { prefix: '', subject: key, label: key, max: null, window: null };
  }
  const prefix = key.slice(0, colon);
  let subject = key.slice(colon + 1);
  if (REPEATED_PREFIX.has(prefix) && subject.startsWith(`${prefix}:`)) {
    subject = subject.slice(prefix.length + 1);
  }
  const entry = CATALOG[prefix];
  if (!entry) {
    return { prefix, subject, label: prefix, max: null, window: null };
  }
  return { prefix, subject, label: entry.label, max: entry.max, window: entry.window };
}
