/**
 * Stable identity for a finding.
 *
 * The fingerprint answers "is this the same problem I saw last time?" across
 * scans, so it is built only from things that do not move when the site
 * changes: the rule, the thing being checked, and a discriminator for rules
 * that can fire more than once on one target (a schema type, a standard's
 * key).
 *
 * Measured values are deliberately NOT inputs. A score moving from 4.1 to 4.3
 * must not look like a new problem, or an agent would never see a fix land.
 *
 * `fp1:` names the scheme. Changing what goes into the hash means `fp2:`, so
 * old and new fingerprints can never be mistaken for each other.
 */
import { createHash } from 'node:crypto';

export const FINGERPRINT_VERSION = 'fp1';

/**
 * Collapse the ways one page can be written down: case of the host, a default
 * port, a trailing slash, a fragment. Query strings are kept, because they can
 * select a different page.
 */
export function normalizeTarget(url: string): string {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return url.trim().toLowerCase();
  }

  parsed.hash = '';
  parsed.hostname = parsed.hostname.toLowerCase();
  if (
    (parsed.protocol === 'https:' && parsed.port === '443') ||
    (parsed.protocol === 'http:' && parsed.port === '80')
  ) {
    parsed.port = '';
  }
  if (parsed.pathname.length > 1 && parsed.pathname.endsWith('/')) {
    parsed.pathname = parsed.pathname.replace(/\/+$/, '');
  }
  return parsed.toString();
}

/** The whole site rather than one page. */
export function siteTarget(origin: string): string {
  return `site:${normalizeTarget(origin)}`;
}

export function fingerprint(ruleId: string, target: string, discriminator?: string): string {
  const canonical = [ruleId, target, discriminator ?? ''].join('\n');
  return `${FINGERPRINT_VERSION}:${createHash('sha256').update(canonical).digest('hex')}`;
}

/**
 * The target alone, hashed.
 *
 * Stored state has to answer "which page is this row about?" without putting a
 * URL of unbounded length into an index. Hashing gives a fixed 68 characters;
 * the readable URL stays in `primary_url` for anyone looking at the row.
 *
 * This is what scopes a scan: a scan of one page may only reconcile rows that
 * share its target, so scanning /pricing can never close a finding on /about.
 */
export function targetKey(target: string): string {
  return `tg1:${createHash('sha256').update(target).digest('hex')}`;
}

/** The finding id readers see: the rule, plus enough fingerprint to be unique. */
export function findingId(ruleId: string, fp: string): string {
  return `${ruleId}~${fp.slice(FINGERPRINT_VERSION.length + 1, FINGERPRINT_VERSION.length + 17)}`;
}
