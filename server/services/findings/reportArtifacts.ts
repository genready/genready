/**
 * Turns a report or a site analysis into generator inputs, so the API and
 * the web report always produce the same file for the same input.
 *
 * The two modes differ only in how robots.txt is fetched:
 *   - 'api': no cache; a file we cannot read is treated as "no file" (the
 *     behaviour API callers have relied on since 2026-09-18).
 *   - 'web': cached per origin for ten minutes; a file we cannot read is
 *     reported as unreadable rather than replaced, because writing a fresh
 *     allow-all file over one we never saw could widen access.
 */
import { pageTypeGroupName } from '../sectionClusterer';
import { schemaTypeFor } from '@shared/schemaTypes';
import { isTrainingBot } from '@shared/siteChecks';
import { DEFAULT_CONTENT_SIGNAL } from '@shared/aiUsagePreferences';
import {
  FIX_CRAWLERS,
  generateJsonLd,
  type JsonLdInput,
  generateLlmsTxt,
  generateRobotsTxt,
  nameBots,
  type GeneratedArtifact,
  type LlmsTxtSectionInput,
} from './artifacts';
import { defaultFetcher } from './verifyService';
import { RobotsLimitError, blockedBots, parseRobots } from '../siteChecks/robotsEval';

export type ArtifactMode = 'api' | 'web';

export type RobotsFetchResult =
  | { kind: 'ok'; body: string }
  | { kind: 'missing' }
  | { kind: 'oversize' }
  | { kind: 'unreadable' };

export const ROBOTS_UNREADABLE_MESSAGE =
  "We couldn't read your robots.txt just now. Try again in a minute.";

const ROBOTS_OVERSIZE_WARNING =
  'Your robots.txt is over 500 KiB. Google and most other crawlers and AI agents stop reading at 500 KiB, so rules past that point are ignored.';
const ROBOTS_OVERSIZE_ADVICE =
  'Use this short allow-all robots.txt instead, then add back the rules you still need. Keep it under 500 KiB.';

const LLMS_DISCOVERY_NOTE =
  'Add <link rel="describedby" href="/llms.txt"> to your page <head>, or send it as an HTTP Link header, so agents can find this file.';

const ROBOTS_CACHE_TTL_MS = 10 * 60 * 1000;
const ROBOTS_CACHE_MAX_ENTRIES = 500;
/** Total size of the cached robots.txt bodies, so the cache can't crowd the single PM2 process. */
const ROBOTS_CACHE_MAX_BYTES = 20 * 1024 * 1024;
/** Google reads the first 500 KiB of a robots.txt; anything bigger we do not try to edit. */
const ROBOTS_MAX_BYTES = 500 * 1024;
/** A robots.txt product token: letters, digits, dot, underscore, hyphen. */
const BOT_TOKEN = /^[A-Za-z0-9._-]{1,64}$/;

/** Required properties per schema.org type, so a generated block is useful rather than bare. */
const REQUIRED_PROPS: Record<string, string[]> = {
  Article: ['headline', 'author', 'datePublished', 'dateModified'],
  NewsArticle: ['headline', 'author', 'datePublished', 'dateModified'],
  BlogPosting: ['headline', 'author', 'datePublished', 'dateModified'],
  Product: ['name', 'description', 'offers'],
  FAQPage: ['mainEntity'],
  Organization: ['name', 'logo'],
  WebPage: ['name', 'description'],
};

const robotsCache = new Map<string, { at: number; result: RobotsFetchResult; bytes: number }>();
let robotsCacheBytes = 0;

export function clearRobotsCache(): void {
  robotsCache.clear();
  robotsCacheBytes = 0;
}

function forgetRobots(origin: string): void {
  const entry = robotsCache.get(origin);
  if (!entry) return;
  robotsCacheBytes -= entry.bytes;
  robotsCache.delete(origin);
}

export function originOf(url: string): string | null {
  try {
    return new URL(url).origin;
  } catch {
    return null;
  }
}

/**
 * Many single-page-app hosts answer /robots.txt with their index.html. Crawlers
 * treat a body that is not robots rules as allow-all, so we treat it as no file
 * rather than editing the site's HTML.
 */
function looksLikeMarkup(body: string): boolean {
  return body.replace(/^[\s\uFEFF]+/, '').startsWith('<');
}

export async function fetchRobots(origin: string): Promise<RobotsFetchResult> {
  try {
    const fetched = await defaultFetcher(`${origin}/robots.txt`);
    if (fetched.status >= 200 && fetched.status < 300) {
      // Crawlers ignore everything past 500 KiB, so we don't edit a file that big either.
      if (
        fetched.truncated === true ||
        Buffer.byteLength(fetched.body, 'utf8') > ROBOTS_MAX_BYTES
      ) {
        return { kind: 'oversize' };
      }
      if (looksLikeMarkup(fetched.body)) return { kind: 'missing' };
      return { kind: 'ok', body: fetched.body };
    }
    if (fetched.status === 404 || fetched.status === 410) return { kind: 'missing' };
    return { kind: 'unreadable' };
  } catch {
    return { kind: 'unreadable' };
  }
}

export async function fetchRobotsCached(
  origin: string,
  now: number = Date.now(),
): Promise<RobotsFetchResult> {
  const hit = robotsCache.get(origin);
  if (hit && now - hit.at <= ROBOTS_CACHE_TTL_MS) return hit.result;

  const result = await fetchRobots(origin);
  if (result.kind !== 'unreadable') {
    forgetRobots(origin);
    const bytes = result.kind === 'ok' ? Buffer.byteLength(result.body, 'utf8') : 0;
    // Map iteration is insertion order, so the first key is the oldest entry.
    while (
      robotsCache.size > 0 &&
      (robotsCache.size >= ROBOTS_CACHE_MAX_ENTRIES ||
        robotsCacheBytes + bytes > ROBOTS_CACHE_MAX_BYTES)
    ) {
      const oldest = robotsCache.keys().next().value;
      if (oldest === undefined) break;
      forgetRobots(oldest);
    }
    robotsCache.set(origin, { at: now, result, bytes });
    robotsCacheBytes += bytes;
  }
  return result;
}

function unreadableRobotsArtifact(): GeneratedArtifact {
  return {
    kind: 'robots_txt',
    filename: 'robots.txt',
    contentType: 'text/plain',
    content: '',
    changed: false,
    containsSiteText: false,
    needsHumanInput: false,
    notes: [ROBOTS_UNREADABLE_MESSAGE],
    summary: [ROBOTS_UNREADABLE_MESSAGE],
    unreadable: true,
  };
}

/**
 * The generator only rewrites whole-site blocks, so an unchanged file can
 * still hold rules that limit a crawler the scan flagged. Say so, by bot
 * name only.
 */
function reviewLine(blocked: readonly string[], content: string, pagePath?: string): string {
  const names = nameBots(blocked);
  if (pagePath === undefined) {
    return `Some rules still limit ${names}. Review them yourself: they block specific paths or share a group with other crawlers.`;
  }
  // The generator lets AI crawlers in through their own groups; whatever still
  // blocks a crawler with no group of its own is a `User-agent: *` rule.
  const rules = parseRobots(content);
  const everyone = blocked.every((bot) => !rules.groups.has(bot.toLowerCase()));
  return everyone
    ? `Some rules still keep ${names} off this page. They cover every crawler, so review them yourself.`
    : `Some rules still keep ${names} off this page. Review them yourself.`;
}

/**
 * The flagged crawlers the generated file still blocks. With the scanned page
 * we can check exactly; without it, an unchanged file may still hold rules.
 */
async function stillBlocked(
  artifact: GeneratedArtifact,
  flagged: readonly string[],
  pagePath?: string,
): Promise<string[]> {
  if (pagePath === undefined) {
    return (artifact.accessChanged ?? artifact.changed) ? [] : [...flagged];
  }
  const [blocked] = await blockedBots(parseRobots(artifact.content), flagged, [pagePath]);
  return blocked;
}

/** The line that tells the owner to review what the fix left, or null when nothing is left. */
async function reviewNote(
  artifact: GeneratedArtifact,
  flagged: readonly string[],
  pagePath?: string,
): Promise<string | null> {
  try {
    const blocked = await stillBlocked(artifact, flagged, pagePath);
    return blocked.length > 0 ? reviewLine(blocked, artifact.content, pagePath) : null;
  } catch (error) {
    // The rules take too long to check for this page, so say what we say without a page.
    if (error instanceof RobotsLimitError) return reviewNote(artifact, flagged);
    throw error;
  }
}

export async function buildRobotsArtifact(
  origin: string,
  bots: readonly string[],
  mode: ArtifactMode,
  flagged: readonly string[] = [],
  pagePath?: string,
): Promise<GeneratedArtifact> {
  const fetched = mode === 'web' ? await fetchRobotsCached(origin) : await fetchRobots(origin);
  if (fetched.kind === 'unreadable' && mode === 'web') return unreadableRobotsArtifact();
  const sitemapUrl = `${origin}/sitemap.xml`;
  if (fetched.kind === 'oversize') return oversizeRobotsArtifact(sitemapUrl, bots);
  const current = fetched.kind === 'ok' ? fetched.body : null;
  const artifact = generateRobotsTxt({
    current,
    sitemapUrl,
    bots,
    pagePath,
    contentSignal: DEFAULT_CONTENT_SIGNAL,
  });
  const line = await reviewNote(artifact, flagged, pagePath);
  if (line === null) return artifact;
  return {
    ...artifact,
    needsHumanInput: true,
    summary: [...artifact.summary, line],
    notes: [...artifact.notes, line],
  };
}

/**
 * Past 500 KiB crawlers ignore the rest of the file, so a short allow-all file
 * serves the site better than an edit. The owner decides which rules to keep.
 */
function oversizeRobotsArtifact(sitemapUrl: string, bots: readonly string[]): GeneratedArtifact {
  const fresh = generateRobotsTxt({
    current: null,
    sitemapUrl,
    bots,
    contentSignal: DEFAULT_CONTENT_SIGNAL,
  });
  return {
    ...fresh,
    needsHumanInput: true,
    summary: [ROBOTS_OVERSIZE_WARNING, ROBOTS_OVERSIZE_ADVICE],
    notes: [ROBOTS_OVERSIZE_WARNING, ROBOTS_OVERSIZE_ADVICE, 'Added the sitemap line.'],
  };
}

/**
 * The scanned page as crawlers request it: path plus query. robots.txt rules
 * match against both, so a page rule written for the path alone would leave
 * `/page?id=5` blocked while the summary said it was open.
 */
export function pagePathFor(report: any): string | undefined {
  try {
    const url = new URL(report.url);
    return `${url.pathname || '/'}${url.search}`;
  } catch {
    return undefined;
  }
}

/** The search bots this scan found blocked, limited to safe robots.txt tokens, once each. */
export function flaggedBotsForReport(report: any): string[] {
  const raw =
    report?.deterministicData?.crawlability_analysis?.robotsAnalysis?.blockedGenerativeAgents;
  if (!Array.isArray(raw)) return [];
  const flagged: string[] = [];
  const seen = new Set<string>();
  for (const name of raw) {
    if (typeof name !== 'string') continue;
    const token = name.trim();
    if (!BOT_TOKEN.test(token) || seen.has(token.toLowerCase())) continue;
    // An old report names these too. To block one is a choice of the owner.
    if (isTrainingBot(token)) continue;
    seen.add(token.toLowerCase());
    flagged.push(token);
  }
  return flagged;
}

/** The crawlers a fix opens the site to, plus every search bot this scan found blocked. */
export function botsForReport(report: any): string[] {
  const seen = new Set<string>(FIX_CRAWLERS.map((b) => b.toLowerCase()));
  const extra = flaggedBotsForReport(report).filter((b) => !seen.has(b.toLowerCase()));
  return [...FIX_CRAWLERS, ...extra];
}

function firstH1(report: any): string | undefined {
  const headings = report?.deterministicData?.structural_signals?.heading_details;
  if (!Array.isArray(headings)) return undefined;
  const h1 = headings.find((h: any) => h?.level === 1 && typeof h.text === 'string');
  return h1?.text?.trim() || undefined;
}

function isoDate(value: unknown): string | undefined {
  if (!value) return undefined;
  const date = new Date(value as string);
  return Number.isNaN(date.getTime()) ? undefined : date.toISOString();
}

/**
 * The structured data the scan found on the page, or undefined when the
 * report has no structured-data measurement. The schema analyzer stores the
 * types as schema_analysis.schema_types_found; detected_types is an older
 * shape some stored reports may still carry.
 */
function existingSchema(report: any): { types: string[]; missingProps: string[] } | undefined {
  const det = report?.deterministicData;
  const schema = det?.schema_analysis;
  const rawTypes = Array.isArray(schema?.schema_types_found)
    ? schema.schema_types_found
    : schema?.detected_types;
  if (!Array.isArray(rawTypes)) return undefined;
  const types = rawTypes
    .map((s: any) => (typeof s === 'string' ? s : s?.type))
    .filter((t: unknown): t is string => typeof t === 'string');
  const rawMissing = det?.enhanced_schema_analysis?.richResultEligibility?.missingForEligibility;
  const missingProps = Array.isArray(rawMissing)
    ? rawMissing.filter((m: unknown): m is string => typeof m === 'string')
    : [];
  return { types, missingProps };
}

const ARTICLE_FIELDS = ['headline', 'author', 'datePublished', 'dateModified'];
const PAGE_FIELDS = ['name'];

/**
 * The measured fields each type may carry. Every field used to go on every
 * type, so a homepage's Organization block got headline, datePublished and an
 * author. Organization takes none: the page H1 is not the company's name, so
 * name stays a TODO rather than a guess.
 */
const FIELDS_BY_TYPE: Record<string, string[]> = {
  Article: ARTICLE_FIELDS,
  BlogPosting: ARTICLE_FIELDS,
  NewsArticle: ARTICLE_FIELDS,
  Product: PAGE_FIELDS,
  FAQPage: PAGE_FIELDS,
  Organization: [],
  WebPage: PAGE_FIELDS,
  CollectionPage: PAGE_FIELDS,
  AboutPage: PAGE_FIELDS,
  ContactPage: PAGE_FIELDS,
};

export function jsonLdInputFor(report: any): JsonLdInput {
  const type = schemaTypeFor(report?.deterministicData?.enhanced_schema_analysis?.likelyPageType);
  const measured: Record<string, string | undefined> = {
    headline: firstH1(report),
    name: firstH1(report),
    author: report.contentAuthor || undefined,
    datePublished: isoDate(report.contentPublishedDate),
    dateModified: isoDate(report.contentLastUpdatedDate),
  };
  const allowed = FIELDS_BY_TYPE[type] ?? PAGE_FIELDS;
  return {
    type,
    url: report.url,
    fields: Object.fromEntries(allowed.map((key) => [key, measured[key]])),
    requiredProps: REQUIRED_PROPS[type] ?? REQUIRED_PROPS.WebPage,
    existing: existingSchema(report),
  };
}

export function buildJsonLdArtifact(report: any): GeneratedArtifact {
  return generateJsonLd(jsonLdInputFor(report));
}

/** A readable name for a page we have no measured title for. */
function nameFromUrl(url: string): string {
  try {
    const path = new URL(url).pathname.replace(/\/$/, '');
    const last = path.split('/').filter(Boolean).pop();
    if (!last) return 'Home';
    return last.replace(/\.\w+$/, '').replace(/[-_]+/g, ' ');
  } catch {
    return url;
  }
}

function llmsSectionsFromPages(
  pages: { url: string; pageType: string; title: string | null }[],
): LlmsTxtSectionInput[] {
  const byType = new Map<string, LlmsTxtSectionInput>();
  for (const page of pages) {
    // A heading in the published file, so words, not the stored key (blog_post).
    // "Top-level pages" fits the section list, not an informational page at any depth.
    const title = page.pageType === 'informational' ? 'Pages' : pageTypeGroupName(page.pageType);
    const section = byType.get(title) ?? { title, links: [] };
    section.links.push({
      name: page.title?.trim() || nameFromUrl(page.url),
      url: page.url,
      notes: null,
    });
    byType.set(title, section);
  }
  return Array.from(byType.values());
}

/** One page is not a site map. Say so rather than shipping a stub. */
export function buildSinglePageLlmsArtifact(origin: string): GeneratedArtifact {
  const artifact = generateLlmsTxt({
    siteName: new URL(origin).hostname,
    summary: null,
    sections: [],
  });
  return {
    ...artifact,
    notes: [
      'This was generated from a single page. Run a site analysis and ask again with domainId to list your real pages.',
      ...artifact.notes,
    ],
  };
}

export function buildSiteLlmsArtifact(
  hostname: string,
  pages: { url: string; pageType: string; title: string | null }[],
): GeneratedArtifact {
  const artifact = generateLlmsTxt({
    siteName: hostname,
    summary: null,
    sections: llmsSectionsFromPages(pages),
  });
  return { ...artifact, notes: [...artifact.notes, LLMS_DISCOVERY_NOTE] };
}

export async function buildReportArtifacts(
  report: any,
  mode: ArtifactMode,
): Promise<{ robots: GeneratedArtifact; jsonld: GeneratedArtifact }> {
  const origin = originOf(report.url);
  if (!origin) throw new Error('Report has no usable URL');
  const robots = await buildRobotsArtifact(
    origin,
    botsForReport(report),
    mode,
    flaggedBotsForReport(report),
    pagePathFor(report),
  );
  return { robots, jsonld: buildJsonLdArtifact(report) };
}

export async function buildDomainArtifacts(
  hostname: string,
  pages: { url: string; pageType: string; title: string | null }[] | null,
  mode: ArtifactMode,
): Promise<{ robots: GeneratedArtifact; llms: GeneratedArtifact | null }> {
  const robots = await buildRobotsArtifact(`https://${hostname}`, FIX_CRAWLERS, mode);
  return { robots, llms: pages ? buildSiteLlmsArtifact(hostname, pages) : null };
}
