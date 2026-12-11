/**
 * Pure matching of Google Search Console properties to monitored domains.
 *
 * GenReady stores a domain hostname lowercase without `www.`
 * (`normalizeHostname` in domainService). Matching compares against that form.
 * Each domain links to exactly one property. See the Phase 2a design spec,
 * "Matching properties to domains". The spec sums URL-prefix variants of one
 * host. This code picks the single best one instead, because summing double
 * counts when an owner verified more than one variant.
 */
import { domainToASCII } from 'node:url';

export const PERMISSION_RANK: Readonly<Record<string, number>> = Object.freeze({
  siteOwner: 3,
  siteFullUser: 2,
  siteRestrictedUser: 1,
  siteUnverifiedUser: 0,
});

export interface NormalizedProperty {
  host: string;
  kind: 'domain' | 'prefix';
}

export interface MatchDomain {
  id: string;
  hostname: string;
}

export interface MatchProperty {
  id: string;
  siteUrl: string;
  permissionLevel: string;
}

export interface DomainLink {
  domainId: string;
  propertyId: string;
  filtered: boolean;
}

const DOMAIN_PREFIX = 'sc-domain:';

function cleanHost(raw: string): string {
  return raw.trim().toLowerCase().replace(/\.$/, '');
}

function rankOf(permissionLevel: string): number {
  return PERMISSION_RANK[permissionLevel] ?? -1;
}

/** True when `host` equals `parent` or is a subdomain of it (label-safe). */
function isSameOrSubdomain(host: string, parent: string): boolean {
  return host === parent || host.endsWith(`.${parent}`);
}

export function normalizePropertyHost(siteUrl: string): NormalizedProperty | null {
  if (siteUrl.startsWith(DOMAIN_PREFIX)) {
    // Google may give a Unicode name. GenReady stores the ASCII (punycode)
    // form, as URL.hostname does. domainToASCII gives '' for an invalid name.
    const host = domainToASCII(cleanHost(siteUrl.slice(DOMAIN_PREFIX.length)));
    return host ? { host, kind: 'domain' } : null;
  }
  let url: URL;
  try {
    url = new URL(siteUrl);
  } catch {
    return null;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  if (url.pathname !== '/' || url.search || url.hash || url.port) return null;
  const host = cleanHost(url.hostname).replace(/^www\./, '');
  return host ? { host, kind: 'prefix' } : null;
}

export function hostPageFilter(host: string): string {
  const escaped = host.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return `^https?://(www\\.)?${escaped}/`;
}

const escapeRegex = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * An anchored regex for one page that matches its http/https, www and
 * trailing-slash variants. The query string stays, escaped as is. The hash is
 * dropped (Google never reports it). Text that is not a URL is matched whole.
 */
export function pageUrlFilter(url: string): string {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return `^${escapeRegex(url.trim())}$`;
  }
  const host = cleanHost(parsed.hostname).replace(/^www\./, '');
  const path = parsed.pathname.replace(/\/+$/, '');
  return `^https?://(www\\.)?${escapeRegex(host)}${escapeRegex(path)}/?${escapeRegex(parsed.search)}$`;
}

export function provesOwnership(
  domainHost: string,
  property: { siteUrl: string; permissionLevel: string },
): boolean {
  if (property.permissionLevel !== 'siteOwner') return false;
  const normalized = normalizePropertyHost(property.siteUrl);
  if (!normalized) return false;
  const host = cleanHost(domainHost);
  return normalized.kind === 'domain'
    ? isSameOrSubdomain(host, normalized.host)
    : host === normalized.host;
}

interface Candidate {
  property: MatchProperty;
  host: string;
  kind: 'domain' | 'prefix';
  rank: number;
}

/**
 * Keep one property per siteUrl: the higher permission, the lower property
 * id on a tie. Two accounts can list the same siteUrl with the same
 * permission, and the row order of a query is not stable: the id keeps the
 * link from flipping between them (which would reload the history).
 */
function dedupeBySiteUrl(properties: readonly MatchProperty[]): MatchProperty[] {
  const best = new Map<string, MatchProperty>();
  for (const p of properties) {
    const current = best.get(p.siteUrl);
    const diff = current ? rankOf(p.permissionLevel) - rankOf(current.permissionLevel) : 1;
    if (!current || diff > 0 || (diff === 0 && p.id < current.id)) best.set(p.siteUrl, p);
  }
  return [...best.values()];
}

function schemeScore(siteUrl: string): number {
  return siteUrl.startsWith('https://') ? 1 : 0;
}

function wwwScore(siteUrl: string): number {
  return /^https?:\/\/www\./i.test(siteUrl) ? 0 : 1;
}

/** Negative when `a` is the better candidate. */
function compareCandidates(a: Candidate, b: Candidate): number {
  if (a.kind !== b.kind) return a.kind === 'prefix' ? -1 : 1;
  if (a.rank !== b.rank) return b.rank - a.rank;
  if (a.kind === 'domain' && a.host.length !== b.host.length) return b.host.length - a.host.length;
  const scheme = schemeScore(b.property.siteUrl) - schemeScore(a.property.siteUrl);
  if (scheme !== 0) return scheme;
  const www = wwwScore(b.property.siteUrl) - wwwScore(a.property.siteUrl);
  if (www !== 0) return www;
  const x = a.property.siteUrl;
  const y = b.property.siteUrl;
  return x < y ? -1 : x > y ? 1 : 0;
}

export function chooseLinks(
  domains: readonly MatchDomain[],
  properties: readonly MatchProperty[],
): DomainLink[] {
  const candidates: Candidate[] = [];
  for (const property of dedupeBySiteUrl(properties)) {
    // Google answers 403 on searchAnalytics for unverified users, so a link
    // to such a property could never load data.
    if (property.permissionLevel === 'siteUnverifiedUser') continue;
    const normalized = normalizePropertyHost(property.siteUrl);
    if (normalized) {
      candidates.push({ property, ...normalized, rank: rankOf(property.permissionLevel) });
    }
  }

  const links: DomainLink[] = [];
  for (const domain of domains) {
    const matching = candidates.filter((c) =>
      c.kind === 'prefix' ? c.host === domain.hostname : isSameOrSubdomain(domain.hostname, c.host),
    );
    if (matching.length === 0) continue;
    const chosen = [...matching].sort(compareCandidates)[0];
    const filtered =
      chosen.kind === 'domain' &&
      (chosen.host !== domain.hostname ||
        domains.some((d) => d.id !== domain.id && d.hostname.endsWith(`.${chosen.host}`)));
    links.push({ domainId: domain.id, propertyId: chosen.property.id, filtered });
  }
  return links;
}
