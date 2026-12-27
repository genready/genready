import { db } from '../db';
import { isSelfHosted } from '../selfHost/mode';
import { and, desc, eq } from 'drizzle-orm';
import { siteAnalyses, siteAnalysisPages, domains } from '@shared/schemas/domains';
import { fetchRobotsTxt, fetchSitemap } from '../utils/crawlFetchers';
import {
  ROBOTS_BLOCKED_MESSAGE,
  ROBOTS_UNCHECKED_MESSAGE,
  SITEMAP_BLOCKED_MESSAGE,
  checkHomepage,
  crawlerRobots,
  filterAllowed,
  type CrawlerRobots,
  type Verdict,
} from '../utils/crawlerRobots';
import { hostCache } from '../utils/hostCache';
import { type SitemapEntry } from './sitemapParser';
import {
  classifyByHtml,
  classifyByUrlPattern,
  classifyWithSignals,
  computeTemplateTypes,
  urlShape,
  type PageType,
} from './pageTypeDetector';
import { runSpiderCrawl } from './spiderCrawler';
import { collectSitemapEntries } from './sitemapCollect';
import { isUnchangedSince } from './siteAnalysisUnchanged';
import { detectSpaShell } from './spaDetection';
import { renderWithBrowser } from './browserRenderer';
import { fetchPageText } from './siteAnalysis/fetchPageText';
import { crawlFeeds } from './feedCrawler';
import { clusterSections } from './sectionClusterer';
import { allocateBudget, autoSampleSize, pickSample } from './sectionSampler';
import type { SectionSnapshot } from '@shared/sections';
import { PAGE_TYPE_WEIGHTS as SHARED_PAGE_TYPE_WEIGHTS } from '@shared/sections';

// Moved to shared/sections.ts so the client can use it too (it needs the
// weight to rank sections against a plan cap). Re-exported here with the
// narrower server-side PageType so existing server callers are unaffected.
export const PAGE_TYPE_WEIGHTS: Record<PageType, number> = SHARED_PAGE_TYPE_WEIGHTS as Record<
  PageType,
  number
>;

export interface ClassifiedUrl {
  url: string;
  pageType: PageType;
  lastmod?: string;
  changefreq?: string;
  unchangedSinceLastRun?: boolean;
}

export interface PageReportScores {
  pageType: PageType;
  overall: number;
  content: number;
  crawlability: number;
  sectionId?: string | null;
}

export interface AggregateScores {
  overall: number;
  content: number;
  crawlability: number;
  byType: Record<string, { overall: number; content: number; crawlability: number; count: number }>;
  bySection?: Record<
    string,
    {
      label: string;
      overall: number;
      content: number;
      crawlability: number;
      count: number;
      totalPages: number;
    }
  >;
}

const MAX_SAMPLE_FETCHES = 20;
/** Per sample page, headers and body together. */
const SAMPLE_FETCH_TIMEOUT_MS = 6000;
const MAX_DISCOVERED_URLS = 20_000;

// Section-scoped analysis. The cloud switches it on (ecosystem.config.cjs). In
// a self-hosted copy it is on, and SECTION_ANALYSIS=off switches it off.
// Gates every write of `sections`/`sectionId` -- discovery and targeted
// re-scans alike -- so a disabled rollout keeps producing sections = null
// and every analysis renders through the legacy byType path.
//
// Read at call time rather than cached in a module-scope constant: a test
// (server/tests/siteAnalysisSections.test.ts) needs to flip this per-test
// via process.env, and a module-scope const captured once at import would
// not observe that.
export function isSectionAnalysisEnabled(): boolean {
  const value = process.env.SECTION_ANALYSIS;
  return isSelfHosted() ? value?.trim() !== 'off' : value === 'on';
}

const EXAMPLE_URLS_PER_SECTION = 3;

export function buildSectionSnapshots(urls: ClassifiedUrl[], partial = false): SectionSnapshot[] {
  return clusterSections(urls).map((section) => ({
    signature: section.signature,
    skeleton: section.skeleton,
    label: section.label,
    pageType: section.pageType,
    totalPages: section.urls.length,
    sampleSize: autoSampleSize(section.urls.length),
    exampleUrls: section.urls.slice(0, EXAMPLE_URLS_PER_SECTION).map((entry) => entry.url),
    ...(partial ? { partial: true as const } : {}),
  }));
}

export function sampleUrls(urls: ClassifiedUrl[], cap: number): ClassifiedUrl[] {
  if (urls.length === 0) return [];
  if (urls.length <= cap) return [...urls];

  const buckets = new Map<PageType, ClassifiedUrl[]>();
  for (const u of urls) {
    const arr = buckets.get(u.pageType) ?? [];
    arr.push(u);
    buckets.set(u.pageType, arr);
  }

  const totalWeight = Array.from(buckets.entries()).reduce(
    (sum, [type, list]) => sum + PAGE_TYPE_WEIGHTS[type] * list.length,
    0,
  );

  const quotas = new Map<PageType, number>();
  let assigned = 0;
  for (const [type, list] of Array.from(buckets.entries())) {
    const share = (PAGE_TYPE_WEIGHTS[type] * list.length) / totalWeight;
    const raw = Math.floor(share * cap);
    const q = Math.min(raw, list.length);
    quotas.set(type, q);
    assigned += q;
  }

  // Distribute remaining slots to highest-weight types first
  const sortedByWeight = Array.from(buckets.keys()).sort(
    (a, b) => PAGE_TYPE_WEIGHTS[b] - PAGE_TYPE_WEIGHTS[a],
  );
  let remaining = cap - assigned;
  for (const type of sortedByWeight) {
    if (remaining <= 0) break;
    const list = buckets.get(type)!;
    const current = quotas.get(type) ?? 0;
    if (current < list.length) {
      quotas.set(type, current + 1);
      remaining--;
    }
  }
  // Second pass for any leftover remaining
  while (remaining > 0) {
    let progressed = false;
    for (const type of sortedByWeight) {
      if (remaining <= 0) break;
      const list = buckets.get(type)!;
      const current = quotas.get(type) ?? 0;
      if (current < list.length) {
        quotas.set(type, current + 1);
        remaining--;
        progressed = true;
      }
    }
    if (!progressed) break;
  }

  const out: ClassifiedUrl[] = [];
  for (const [type, q] of Array.from(quotas.entries())) {
    const list = buckets.get(type)!;
    out.push(...list.slice(0, q));
  }
  return out;
}

/** Null when the weights add up to nothing, so that no caller divides by 0. */
function weightedScores(
  items: { scores: Pick<PageReportScores, 'overall' | 'content' | 'crawlability'>; w: number }[],
): Pick<AggregateScores, 'overall' | 'content' | 'crawlability'> | null {
  const total = items.reduce((sum, { w }) => sum + w, 0);
  if (total === 0) return null;
  const mean = (key: 'overall' | 'content' | 'crawlability') =>
    items.reduce((sum, { scores, w }) => sum + scores[key] * w, 0) / total;
  return {
    overall: mean('overall'),
    content: mean('content'),
    crawlability: mean('crawlability'),
  };
}

/**
 * The score of a website from the pages that gave a result. The caller leaves
 * out every page without one. Null without a page: there is no score then,
 * which is not a score of 0.
 */
export function aggregateScores(
  reports: PageReportScores[],
  sections?: SectionSnapshot[] | null,
): AggregateScores | null {
  if (reports.length === 0) return null;

  const byType: AggregateScores['byType'] = {};
  for (const r of reports) {
    const existing = byType[r.pageType] ?? { overall: 0, content: 0, crawlability: 0, count: 0 };
    const n = existing.count + 1;
    byType[r.pageType] = {
      overall: (existing.overall * existing.count + r.overall) / n,
      content: (existing.content * existing.count + r.content) / n,
      crawlability: (existing.crawlability * existing.count + r.crawlability) / n,
      count: n,
    };
  }

  // Weight by page type across scanned reports.
  const byPageType = weightedScores(
    reports.map((r) => ({ scores: r, w: PAGE_TYPE_WEIGHTS[r.pageType] ?? 1.0 })),
  );
  if (!byPageType) return null;

  const usable = (sections ?? []).filter((s) => s.totalPages > 0);
  if (usable.length === 0) return { ...byPageType, byType };

  // A section is homogeneous by construction, so the plain mean of its sampled
  // pages is the right estimator for the section as a whole.
  const bySection: NonNullable<AggregateScores['bySection']> = {};
  for (const section of usable) {
    const members = reports.filter((r) => r.sectionId === section.signature);
    if (members.length === 0) continue;
    const mean = (pick: (r: PageReportScores) => number) =>
      members.reduce((sum, r) => sum + pick(r), 0) / members.length;
    bySection[section.signature] = {
      label: section.label,
      overall: mean((r) => r.overall),
      content: mean((r) => r.content),
      crawlability: mean((r) => r.crawlability),
      count: members.length,
      totalPages: section.totalPages,
    };
  }

  const bySectionSize = weightedScores(
    usable.flatMap((section) => {
      const scores = bySection[section.signature];
      if (!scores) return [];
      const typeWeight = PAGE_TYPE_WEIGHTS[section.pageType as PageType] ?? 1.0;
      return [{ scores, w: typeWeight * section.totalPages }];
    }),
  );

  // Without a result in any section, the pages outside them are all we know.
  return { ...(bySectionSize ?? byPageType), byType, bySection };
}

// ---- Discovery orchestration ----

export async function startDiscovery(
  userId: string,
  domainId: string,
  opts: {
    seedUrls?: string[];
    /** Set when the API started this run, so its webhooks have somewhere to go. */
    apiKeyId?: string;
    /** Curation to apply when discovery finishes, for runs with no human. */
    autoCuration?: unknown;
  } = {},
): Promise<{ siteAnalysisId: string }> {
  const [domainRow] = await db.select().from(domains).where(eq(domains.id, domainId));
  if (!domainRow || domainRow.userId !== userId) {
    throw new Error('domain not found');
  }

  const [row] = await db
    .insert(siteAnalyses)
    .values({
      domainId,
      userId,
      status: 'discovering',
      apiKeyId: opts.apiKeyId ?? null,
      autoCuration: opts.autoCuration ?? null,
    })
    .returning();

  void runDiscovery(row.id, domainRow.hostname, domainRow.id, opts.seedUrls ?? [])
    .then(async () => {
      // A run the API started has nobody to curate it, so it curates itself
      // and goes straight on to scanning. Imported here rather than at the top
      // because that module needs submitCuration from this one.
      const { applyAutoCuration } = await import('./siteAnalysis/applyAutoCuration');
      await applyAutoCuration(row.id);
    })
    .catch(async (err) => {
      await db
        .update(siteAnalyses)
        .set({ status: 'failed', errorMessage: String((err as Error)?.message ?? err) })
        .where(eq(siteAnalyses.id, row.id));
    });

  return { siteAnalysisId: row.id };
}

async function fetchPreviousUrlTimestamps(
  domainId: string,
  excludeAnalysisId: string,
): Promise<{ byUrl: Map<string, ClassifiedUrl>; completedAt: Date | null }> {
  const [prev] = await db
    .select()
    .from(siteAnalyses)
    .where(and(eq(siteAnalyses.domainId, domainId), eq(siteAnalyses.status, 'complete')))
    .orderBy(desc(siteAnalyses.completedAt))
    .limit(1);
  if (!prev || prev.id === excludeAnalysisId) {
    return { byUrl: new Map(), completedAt: null };
  }
  const discovered = (prev.discoveredUrls as ClassifiedUrl[] | null) ?? [];
  return {
    byUrl: new Map(discovered.map((d) => [d.url, d])),
    completedAt: prev.completedAt,
  };
}

async function runDiscovery(
  siteAnalysisId: string,
  hostname: string,
  domainId: string,
  seedUrls: string[],
): Promise<void> {
  const base = `https://${hostname}`;

  // A new run reads the site's files again: an owner who just corrected
  // robots.txt must not get the answer of a few minutes ago.
  hostCache.clearHost(hostname);
  const robotsTxt = (await fetchRobotsTxt(hostname, base)).content;
  const robots = crawlerRobots(hostname, robotsTxt);
  // First, before the lists: their checks can use up all the time.
  let homepage = await checkHomepage(`${base}/`, robots);
  const sitemapUrls = sitemapRefs(robotsTxt ?? '', base, robots);

  // Track which sitemap each URL was discovered in so the classifier can
  // use sitemap names (post-sitemap.xml, product-sitemap.xml, …) as signals.
  const {
    entries: entriesByUrl,
    sourceByUrl,
    unread: sitemapUnread,
  } = await collectSitemapEntries(
    sitemapUrls,
    (url) => fetchSitemap(hostname, url),
    MAX_DISCOVERED_URLS,
  );

  const listedEntries = Array.from(entriesByUrl.values()).filter((e) =>
    belongsToHost(e.url, hostname),
  );
  const sameDomainEntries = await filterAllowed(listedEntries, robots);

  if (sameDomainEntries.length === 0) {
    // Fallback to spider crawl
    const sitemapBlocked = listedEntries.length > 0 && robots.usage.unchecked === 0;
    const spiderResults = await runSpiderCrawl({
      hostname,
      seedUrls,
      robots,
      onHomepageChecked: (verdict) => {
        homepage = verdict;
      },
    });
    if (spiderResults.length === 0) {
      await db
        .update(siteAnalyses)
        .set({
          status: 'failed',
          errorMessage: noPagesReason(homepage, sitemapBlocked),
        })
        .where(eq(siteAnalyses.id, siteAnalysisId));
      return;
    }

    const distribution = spiderResults.reduce<Record<string, number>>((acc, r) => {
      acc[r.pageType] = (acc[r.pageType] ?? 0) + 1;
      return acc;
    }, {});

    await db
      .update(siteAnalyses)
      .set({
        status: 'awaiting_curation',
        discoveredUrls: spiderResults,
        sections: isSectionAnalysisEnabled() ? buildSectionSnapshots(spiderResults) : null,
        pageTypeDistribution: distribution,
        totalPages: spiderResults.length,
        errorMessage: `${sitemapNote(sitemapUrls, sitemapUnread, listedEntries, sitemapBlocked)}; discovered ${spiderResults.length} pages via link crawl.`,
      })
      .where(eq(siteAnalyses.id, siteAnalysisId));
    return;
  }

  // Append any user-supplied seed URLs to the sitemap results
  const newSeeds = Array.from(new Set(seedUrls))
    .filter((seed) => belongsToHost(seed, hostname) && !entriesByUrl.has(seed))
    .map((url): SitemapEntry => ({ url }));
  for (const e of await filterAllowed(newSeeds, robots)) {
    sameDomainEntries.push(e);
    entriesByUrl.set(e.url, e);
  }

  // Fetch the homepage once — we need it for feed discovery (link rel="alternate")
  // and it doubles as the first HTML sample when the homepage is in the pool.
  let homepageHtml: string | undefined;
  if (homepage === 'allowed') {
    try {
      homepageHtml = (await fetchPageText(base + '/', SAMPLE_FETCH_TIMEOUT_MS))?.text;
    } catch {
      /* ignore — we'll just skip link-based feed discovery */
    }
  }

  // Feed crawl runs in parallel with the HTML sampling below.
  const feedPromise = crawlFeeds(hostname, homepageHtml, robots).catch(() => ({
    urls: new Set<string>(),
    feedsFound: [],
  }));

  const sampleIndices = pickSampleIndices(sameDomainEntries.length, MAX_SAMPLE_FETCHES);
  const htmlCache = new Map<string, string>();
  if (homepageHtml) htmlCache.set(base + '/', homepageHtml);
  let sampleBrowserBudget = 5;
  await Promise.all(
    sampleIndices.map(async (i) => {
      const u = sameDomainEntries[i].url;
      if (htmlCache.has(u)) return; // already got the homepage above
      try {
        const page = await fetchPageText(u, SAMPLE_FETCH_TIMEOUT_MS);
        if (!page) return;
        let html = page.text;
        if (sampleBrowserBudget > 0 && detectSpaShell(html).likelySpa) {
          sampleBrowserBudget--;
          try {
            const rendered = await renderWithBrowser(u);
            if (rendered.html) html = rendered.html;
          } catch {
            /* fall through */
          }
        }
        htmlCache.set(u, html);
      } catch {
        /* ignore */
      }
    }),
  );

  const { urls: feedUrls } = await feedPromise;

  // Pass 1: classify every sampled URL with full HTML signals so we can
  // build a picture of which URL shapes correspond to which page types.
  const sampledClassifications: Array<{ url: string; pageType: PageType }> = [];
  for (const entry of sameDomainEntries) {
    const html = htmlCache.get(entry.url);
    if (!html) continue;
    sampledClassifications.push({
      url: entry.url,
      pageType: classifyByHtml(html, entry.url, hostname),
    });
  }
  const templateByShape = computeTemplateTypes(sampledClassifications);

  const { byUrl: prevByUrl, completedAt: prevCompletedAt } = await fetchPreviousUrlTimestamps(
    domainId,
    siteAnalysisId,
  );

  // Pass 2: every URL gets classified by combining every available signal:
  // feed membership → sitemap filename → HTML → template → URL pattern.
  const classified: ClassifiedUrl[] = sameDomainEntries.map((entry) => {
    const result = classifyWithSignals({
      url: entry.url,
      hostname,
      html: htmlCache.get(entry.url),
      inFeed: feedUrls.has(entry.url),
      sitemapSource: sourceByUrl.get(entry.url),
      templateType: templateByShape.get(urlShape(entry.url)),
    });
    const unchanged = isUnchangedSince(
      { lastmod: entry.lastmod, changefreq: entry.changefreq },
      prevByUrl.get(entry.url),
      prevCompletedAt,
    );
    return {
      url: entry.url,
      pageType: result.pageType,
      lastmod: entry.lastmod,
      changefreq: entry.changefreq,
      unchangedSinceLastRun: unchanged || undefined,
    };
  });

  const distribution = classified.reduce<Record<string, number>>((acc, c) => {
    acc[c.pageType] = (acc[c.pageType] ?? 0) + 1;
    return acc;
  }, {});

  await db
    .update(siteAnalyses)
    .set({
      status: 'awaiting_curation',
      discoveredUrls: classified,
      sections: isSectionAnalysisEnabled() ? buildSectionSnapshots(classified) : null,
      pageTypeDistribution: distribution,
      totalPages: classified.length,
    })
    .where(eq(siteAnalyses.id, siteAnalysisId));
}

/** Why discovery followed links and did not use the sitemap. */
function sitemapNote(
  sitemapUrls: readonly string[],
  sitemapUnread: boolean,
  listed: readonly SitemapEntry[],
  sitemapBlocked: boolean,
): string {
  if (sitemapUrls.length === 0) return 'robots.txt does not allow us to read the sitemap';
  if (listed.length === 0) return sitemapUnread ? 'Sitemap could not be read' : 'Sitemap missing';
  if (sitemapBlocked) return 'robots.txt does not allow us to read the pages of the sitemap';
  return 'We could not check the pages of the sitemap against robots.txt in time';
}

/** Why discovery found no page. The state of the homepage decides. */
function noPagesReason(homepage: Verdict, sitemapBlocked: boolean): string {
  if (homepage === 'blocked') return ROBOTS_BLOCKED_MESSAGE;
  if (homepage === 'unchecked') return ROBOTS_UNCHECKED_MESSAGE;
  // We were allowed to read the homepage, but it gave us nothing.
  if (sitemapBlocked) return SITEMAP_BLOCKED_MESSAGE;
  return 'Could not discover any pages. We could not read the homepage, and we found no other page to scan.';
}

/** The sitemaps robots.txt names, or the usual address when we may read it. */
function sitemapRefs(robotsTxt: string, base: string, robots: CrawlerRobots): string[] {
  const refs = Array.from(robotsTxt.matchAll(/^\s*sitemap:\s*(\S+)/gim)).map((m) => m[1]);
  if (refs.length > 0) return refs;
  const usual = new URL('/sitemap.xml', base).toString();
  return robots.isAllowed(usual) ? [usual] : [];
}

export function belongsToHost(url: string, hostname: string): boolean {
  try {
    const u = new URL(url);
    return u.hostname === hostname || u.hostname === `www.${hostname}`;
  } catch {
    return false;
  }
}

function pickSampleIndices(total: number, sampleSize: number): number[] {
  if (total <= sampleSize) return Array.from({ length: total }, (_, i) => i);
  const out = new Set<number>();
  const step = Math.max(1, Math.floor(total / sampleSize));
  for (let i = 0; out.size < sampleSize && i < total; i += step) out.add(i);
  return Array.from(out);
}

/**
 * The homepage is always analyzed, whatever the user curated.
 *
 * It carries the heaviest page-type weight (3.0) and it is the page the
 * report shows a screenshot of, so a run that skipped it produced both a
 * skewed domain score and an empty hero. Curation decides everything else;
 * this one page is not optional.
 *
 * Returns the homepage entry that was added, or null when it was already in
 * the sample. Mutates `sampled` in place: when the plan cap is already full
 * the lowest-weighted page is dropped to make room, since any evicted page
 * is worth less to the score than the homepage is.
 */
export function ensureHomepageSampled(
  sampled: ClassifiedUrl[],
  hostname: string,
  discovered: ClassifiedUrl[],
  planCap: number,
): ClassifiedUrl | null {
  if (!hostname) return null;

  const isHome = (u: string) => {
    try {
      const parsed = new URL(u);
      return parsed.pathname === '/' || parsed.pathname === '';
    } catch {
      return false;
    }
  };

  if (sampled.some((s) => isHome(s.url))) return null;

  const discoveredHome = discovered.find((d) => d.pageType === 'homepage' || isHome(d.url));
  const entry: ClassifiedUrl = discoveredHome ?? {
    url: `https://${hostname}/`,
    pageType: 'homepage',
  };

  if (sampled.length >= planCap && planCap > 0) {
    let weakestIndex = 0;
    let weakestWeight = Infinity;
    sampled.forEach((page, i) => {
      const w = PAGE_TYPE_WEIGHTS[page.pageType as PageType] ?? 1.0;
      if (w < weakestWeight) {
        weakestWeight = w;
        weakestIndex = i;
      }
    });
    sampled.splice(weakestIndex, 1);
  }

  sampled.unshift(entry);
  return entry;
}

/**
 * ensureHomepageSampled for a run, unless robots.txt keeps us off the
 * homepage. Discovery leaves blocked pages out, so a homepage it found is
 * allowed and only a missing one needs the check.
 */
async function addHomepage(
  sampled: ClassifiedUrl[],
  hostname: string,
  discovered: ClassifiedUrl[],
  planCap: number,
): Promise<ClassifiedUrl | null> {
  if (hostname && !discovered.some((d) => d.pageType === 'homepage')) {
    const home = `https://${hostname}/`;
    const { content } = await fetchRobotsTxt(hostname, home);
    if (!crawlerRobots(hostname, content).isAllowed(home)) return null;
  }
  return ensureHomepageSampled(sampled, hostname, discovered, planCap);
}

/** A run with no page would end as a complete report with a score of 0. */
function requirePages(sampled: ClassifiedUrl[]): void {
  if (sampled.length === 0)
    throw new Error('No page to scan. Choose at least one page of this site.');
}

export async function submitCuration(
  siteAnalysisId: string,
  userId: string,
  selectedUrls: string[],
  planCap: number,
): Promise<void> {
  const [row] = await db.select().from(siteAnalyses).where(eq(siteAnalyses.id, siteAnalysisId));
  if (!row || row.userId !== userId) throw new Error('site analysis not found');
  if (row.status !== 'awaiting_curation') {
    throw new Error(`cannot curate in status ${row.status}`);
  }
  // Symmetric to submitSectionCuration's own guard: this endpoint dispatches
  // on request body shape, not on the SECTION_ANALYSIS flag, so a stale tab
  // or a direct API client can still post a flat {selectedUrls} body against
  // an analysis that has real persisted sections. Without this check,
  // `sections` stays populated but every inserted page row gets no
  // sectionId, so aggregateScores finds sections with zero members and
  // weights the pages by page type only, next to an empty bySection.
  const persistedSections = (row.sections as SectionSnapshot[] | null) ?? [];
  if (persistedSections.length > 0) {
    throw new Error('this site analysis has sections; curate it by section instead');
  }

  const [domainRow] = await db.select().from(domains).where(eq(domains.id, row.domainId));
  const hostname = domainRow?.hostname ?? '';

  const discovered = (row.discoveredUrls as ClassifiedUrl[]) ?? [];
  const byUrl = new Map(discovered.map((d) => [d.url, d]));
  const chosen: ClassifiedUrl[] = [];
  for (const url of selectedUrls) {
    const entry = byUrl.get(url);
    if (entry) {
      chosen.push(entry);
    } else if (hostname && belongsToHost(url, hostname)) {
      chosen.push({ url, pageType: classifyByUrlPattern(url, hostname) });
    }
  }

  const sampled = sampleUrls(chosen, planCap);
  const forcedHome = await addHomepage(sampled, hostname, discovered, planCap);
  if (forcedHome && !chosen.some((c) => c.url === forcedHome.url)) {
    chosen.push(forcedHome);
  }
  requirePages(sampled);

  // Clear any stale page rows from a previous attempt. Paranoia: the status
  // gate above should already prevent double-curation in normal flows, but
  // manual status fiddling during debugging has produced compounding counters.
  await db.delete(siteAnalysisPages).where(eq(siteAnalysisPages.siteAnalysisId, siteAnalysisId));

  await db
    .update(siteAnalyses)
    .set({
      status: 'queued',
      selectedUrls: chosen,
      sampledUrls: sampled,
      totalPages: sampled.length,
      completedPages: 0,
      failedPages: 0,
      aggregateScores: null,
      startedAt: new Date(),
      completedAt: null,
      errorMessage: null,
    })
    .where(eq(siteAnalyses.id, siteAnalysisId));

  if (sampled.length > 0) {
    await db.insert(siteAnalysisPages).values(
      sampled.map((s) => ({
        siteAnalysisId,
        url: s.url,
        pageType: s.pageType,
        weight: String(PAGE_TYPE_WEIGHTS[s.pageType]),
        status: 'pending' as const,
      })),
    );
  }
}

export interface SectionSelection {
  signature: string;
  sampleSize: number;
}

// Section-aware curation. The client proposes which sections to sample and
// how deep; the server re-derives sections from the persisted discovery
// snapshot and clamps every proposed size against the section's real extent
// and the caller's plan cap before anything is scheduled. This is the only
// path that must be trusted with an untrusted sampleSize, so the clamp
// happens before allocateBudget ever sees the number, not after.
export async function submitSectionCuration(
  siteAnalysisId: string,
  userId: string,
  selections: SectionSelection[],
  extraUrls: string[],
  planCap: number,
): Promise<void> {
  const [row] = await db.select().from(siteAnalyses).where(eq(siteAnalyses.id, siteAnalysisId));
  if (!row || row.userId !== userId) throw new Error('site analysis not found');
  if (row.status !== 'awaiting_curation') {
    throw new Error(`cannot curate in status ${row.status}`);
  }
  // Gate by persisted state, not by the SECTION_ANALYSIS flag: a client
  // could otherwise post a hand-crafted {sections, extraUrls} body straight
  // at this endpoint (it dispatches on request shape, not on the flag) and
  // have real section snapshots written even with the rollout off. An
  // analysis with no persisted sections has nothing to curate by section,
  // independent of any flag, and this also does the right thing on a
  // flag-flip from on to off, where sections legitimately exist already.
  const persisted = (row.sections as SectionSnapshot[] | null) ?? [];
  if (persisted.length === 0) {
    throw new Error('this site analysis has no sections; curate it by URL instead');
  }

  const [domainRow] = await db.select().from(domains).where(eq(domains.id, row.domainId));
  const hostname = domainRow?.hostname ?? '';

  const discovered = (row.discoveredUrls as ClassifiedUrl[]) ?? [];
  const sections = clusterSections(discovered);
  const bySignature = new Map(sections.map((s) => [s.signature, s]));

  // The client proposes; the server decides. Unknown signatures are dropped
  // and every size is clamped before the budget is allocated.
  const requests = selections
    .filter((sel) => bySignature.has(sel.signature) && sel.sampleSize > 0)
    .map((sel) => {
      const section = bySignature.get(sel.signature)!;
      return {
        signature: sel.signature,
        totalPages: section.urls.length,
        requested: Math.min(Math.max(1, Math.floor(sel.sampleSize)), section.urls.length),
        typeWeight: PAGE_TYPE_WEIGHTS[section.pageType as PageType] ?? 1.0,
      };
    });

  const { allocated } = allocateBudget(requests, planCap);

  const sampled: ClassifiedUrl[] = [];
  const sectionIdByUrl = new Map<string, string>();
  for (const [signature, n] of Array.from(allocated.entries())) {
    const section = bySignature.get(signature);
    if (!section) continue;
    for (const picked of pickSample(section, n)) {
      sampled.push(picked);
      sectionIdByUrl.set(picked.url, signature);
    }
  }

  // Manually added URLs bypass sampling but still count against the cap.
  const seen = new Set(sampled.map((s) => s.url));
  for (const url of extraUrls) {
    if (sampled.length >= planCap) break;
    if (seen.has(url) || !belongsToHost(url, hostname)) continue;
    seen.add(url);
    sampled.push({ url, pageType: classifyByUrlPattern(url, hostname) });
  }

  // The homepage is never left out, even when its section was deselected or
  // the budget did not reach it. It is attached to the homepage section when
  // one exists so section aggregation still has a member to average, and its
  // sampleSize is bumped to match the extra page.
  const forcedHome = await addHomepage(sampled, hostname, discovered, planCap);
  requirePages(sampled);
  let homeSignature: string | null = null;
  if (forcedHome) {
    const homeSection =
      sections.find((sec) => sec.urls.some((u) => u.url === forcedHome.url)) ??
      sections.find((sec) => sec.pageType === 'homepage');
    if (homeSection) {
      homeSignature = homeSection.signature;
      sectionIdByUrl.set(forcedHome.url, homeSection.signature);
    }
  }

  const selected = sections
    .filter((s) => allocated.has(s.signature) || (homeSignature && s.signature === homeSignature))
    .flatMap((s) => s.urls);

  const snapshots = buildSectionSnapshots(discovered).map((snap) => {
    const base = allocated.get(snap.signature) ?? 0;
    const bump = homeSignature && snap.signature === homeSignature ? 1 : 0;
    return { ...snap, sampleSize: base + bump };
  });

  // Compare-and-swap inside a transaction: the status transition happens
  // before any page-row write and is conditional on the row still being in
  // 'awaiting_curation'. Two concurrent /curate calls can both pass the
  // early read+status check above, but only one can win this conditional
  // update — the loser's WHERE clause matches zero rows and throws before
  // touching siteAnalysisPages. Wrapping the claim, delete, and insert in a
  // single transaction closes the companion failure mode: if the delete or
  // insert throws after the claim already flipped status to 'queued', the
  // whole transaction rolls back, so the row lands back on
  // 'awaiting_curation' with its previous page rows intact instead of being
  // stuck 'queued' with stale pages and no way to re-curate.
  await db.transaction(async (tx) => {
    const claimed = await tx
      .update(siteAnalyses)
      .set({
        status: 'queued',
        selectedUrls: selected,
        sampledUrls: sampled,
        sections: snapshots,
        totalPages: sampled.length,
        completedPages: 0,
        failedPages: 0,
        aggregateScores: null,
        startedAt: new Date(),
        completedAt: null,
        errorMessage: null,
      })
      .where(and(eq(siteAnalyses.id, siteAnalysisId), eq(siteAnalyses.status, 'awaiting_curation')))
      .returning({ id: siteAnalyses.id });

    if (claimed.length === 0) {
      throw new Error('site analysis is no longer awaiting curation');
    }

    await tx.delete(siteAnalysisPages).where(eq(siteAnalysisPages.siteAnalysisId, siteAnalysisId));

    if (sampled.length > 0) {
      await tx.insert(siteAnalysisPages).values(
        sampled.map((s) => ({
          siteAnalysisId,
          url: s.url,
          pageType: s.pageType,
          weight: String(PAGE_TYPE_WEIGHTS[s.pageType as PageType] ?? 1.0),
          sectionId: sectionIdByUrl.get(s.url) ?? null,
          status: 'pending' as const,
        })),
      );
    }
  });
}

// Skip discovery/curation: run a site analysis against a known list of URLs.
// Used for "smart re-scan" and "issue fix bundling" — the caller already knows
// exactly which pages to re-evaluate.
export async function startTargetedAnalysis(
  userId: string,
  domainId: string,
  urls: string[],
  planCap: number,
  kind: 'full' | 'rescan' = 'full',
): Promise<{ siteAnalysisId: string; accepted: number }> {
  const [domainRow] = await db.select().from(domains).where(eq(domains.id, domainId));
  if (!domainRow || domainRow.userId !== userId) {
    throw new Error('domain not found');
  }

  const hostname = domainRow.hostname;
  const classified: ClassifiedUrl[] = [];
  const seen = new Set<string>();
  for (const url of urls) {
    if (seen.has(url)) continue;
    seen.add(url);
    if (!belongsToHost(url, hostname)) continue;
    classified.push({ url, pageType: classifyByUrlPattern(url, hostname) });
  }

  if (classified.length === 0) {
    throw new Error('no valid URLs for this domain');
  }

  const sampled = sampleUrls(classified, planCap);

  // Gated identically to the discovery paths: with the rollout flag off, a
  // targeted re-scan (smart re-scan, issue fix verification) must behave
  // exactly like a legacy run -- sections = null, sectionId = null on every
  // page row -- rather than always carrying real (partial) sections
  // regardless of the flag. Without this, a user who never opted into
  // section-scoped analysis still gets per-section evidence lines on a
  // "verify fix" run.
  const sectionAnalysisEnabled = isSectionAnalysisEnabled();
  const snapshots = sectionAnalysisEnabled ? buildSectionSnapshots(sampled, true) : null;

  // Map each sampled URL to its section so page rows carry section_id --
  // only computed when the flag is on; otherwise every page row's sectionId
  // stays null via the `?? null` below.
  const sectionIdByUrl = new Map<string, string>();
  if (sectionAnalysisEnabled) {
    for (const section of clusterSections(sampled)) {
      for (const entry of section.urls) sectionIdByUrl.set(entry.url, section.signature);
    }
  }

  const [row] = await db
    .insert(siteAnalyses)
    .values({
      domainId,
      userId,
      kind,
      status: 'queued',
      discoveredUrls: classified,
      selectedUrls: classified,
      sampledUrls: sampled,
      sections: snapshots,
      totalPages: sampled.length,
      pageTypeDistribution: sampled.reduce<Record<string, number>>((acc, c) => {
        acc[c.pageType] = (acc[c.pageType] ?? 0) + 1;
        return acc;
      }, {}),
      startedAt: new Date(),
    })
    .returning();

  await db.insert(siteAnalysisPages).values(
    sampled.map((s) => ({
      siteAnalysisId: row.id,
      url: s.url,
      pageType: s.pageType,
      weight: String(PAGE_TYPE_WEIGHTS[s.pageType]),
      sectionId: sectionIdByUrl.get(s.url) ?? null,
      status: 'pending' as const,
    })),
  );

  return { siteAnalysisId: row.id, accepted: sampled.length };
}
