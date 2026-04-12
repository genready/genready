import { db } from '../db';
import { eq } from 'drizzle-orm';
import { siteAnalyses, siteAnalysisPages, domains } from '@shared/schemas/domains';
import { fetchRobotsTxt, fetchSitemap } from '../utils/crawlFetchers';
import { extractSitemapUrls, isSitemapIndex } from './sitemapParser';
import { classifyByHtml, classifyByUrlPattern, type PageType } from './pageTypeDetector';
import { fetchWithTimeout } from '../utils/fetchWithTimeout';
import { runSpiderCrawl } from './spiderCrawler';

export const PAGE_TYPE_WEIGHTS: Record<PageType, number> = {
  homepage: 3.0,
  landing: 2.0,
  product: 1.5,
  blog_post: 1.5,
  documentation: 1.2,
  informational: 1.0,
  utility: 0.5,
};

export interface ClassifiedUrl {
  url: string;
  pageType: PageType;
}

export interface PageReportScores {
  pageType: PageType;
  overall: number;
  content: number;
  crawlability: number;
}

export interface AggregateScores {
  overall: number;
  content: number;
  crawlability: number;
  byType: Record<string, { overall: number; content: number; crawlability: number; count: number }>;
}

const MAX_SAMPLE_FETCHES = 20;
const MAX_DISCOVERED_URLS = 20_000;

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

export function aggregateScores(reports: PageReportScores[]): AggregateScores {
  if (reports.length === 0) {
    return { overall: 0, content: 0, crawlability: 0, byType: {} };
  }

  let totalW = 0;
  let overallSum = 0;
  let contentSum = 0;
  let crawlSum = 0;
  const byType: AggregateScores['byType'] = {};

  for (const r of reports) {
    const w = PAGE_TYPE_WEIGHTS[r.pageType];
    totalW += w;
    overallSum += r.overall * w;
    contentSum += r.content * w;
    crawlSum += r.crawlability * w;

    const existing = byType[r.pageType] ?? {
      overall: 0,
      content: 0,
      crawlability: 0,
      count: 0,
    };
    const n = existing.count + 1;
    byType[r.pageType] = {
      overall: (existing.overall * existing.count + r.overall) / n,
      content: (existing.content * existing.count + r.content) / n,
      crawlability: (existing.crawlability * existing.count + r.crawlability) / n,
      count: n,
    };
  }

  return {
    overall: overallSum / totalW,
    content: contentSum / totalW,
    crawlability: crawlSum / totalW,
    byType,
  };
}

// ---- Discovery orchestration ----

export async function startDiscovery(
  userId: string,
  domainId: string,
): Promise<{ siteAnalysisId: string }> {
  const [domainRow] = await db.select().from(domains).where(eq(domains.id, domainId));
  if (!domainRow || domainRow.userId !== userId) {
    throw new Error('domain not found');
  }

  const [row] = await db
    .insert(siteAnalyses)
    .values({ domainId, userId, status: 'discovering' })
    .returning();

  void runDiscovery(row.id, domainRow.hostname).catch(async (err) => {
    await db
      .update(siteAnalyses)
      .set({ status: 'failed', errorMessage: String((err as Error)?.message ?? err) })
      .where(eq(siteAnalyses.id, row.id));
  });

  return { siteAnalysisId: row.id };
}

async function runDiscovery(siteAnalysisId: string, hostname: string): Promise<void> {
  const base = `https://${hostname}`;

  const robots = await fetchRobotsTxt(hostname, base);
  const sitemapUrls = extractSitemapRefs(robots.content ?? '', base);

  const collected = new Set<string>();
  for (const smUrl of sitemapUrls) {
    if (collected.size >= MAX_DISCOVERED_URLS) break;
    const res = await fetchSitemap(hostname, smUrl);
    if (!res.content) continue;
    if (isSitemapIndex(res.content)) {
      const idx = extractSitemapUrls(res.content);
      for (const child of idx.sitemapUrls.slice(0, 50)) {
        const childRes = await fetchSitemap(hostname, child);
        if (childRes.content) {
          extractSitemapUrls(childRes.content).urls.forEach((u) => collected.add(u));
        }
      }
    } else {
      extractSitemapUrls(res.content).urls.forEach((u) => collected.add(u));
    }
  }

  const sameDomain = Array.from(collected).filter((u) => belongsToHost(u, hostname));

  if (sameDomain.length === 0) {
    // Fallback to spider crawl
    const spiderResults = await runSpiderCrawl({ hostname });
    if (spiderResults.length === 0) {
      await db
        .update(siteAnalyses)
        .set({
          status: 'failed',
          errorMessage:
            'Could not discover any pages. The site has no sitemap and no crawlable internal links from the homepage.',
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
        pageTypeDistribution: distribution,
        totalPages: spiderResults.length,
        errorMessage: `Sitemap missing; discovered ${spiderResults.length} pages via link crawl.`,
      })
      .where(eq(siteAnalyses.id, siteAnalysisId));
    return;
  }

  const sampleIndices = pickSampleIndices(sameDomain.length, MAX_SAMPLE_FETCHES);
  const htmlCache = new Map<string, string>();
  await Promise.all(
    sampleIndices.map(async (i) => {
      try {
        const resp = await fetchWithTimeout(sameDomain[i], {}, 6000);
        if (resp.ok) htmlCache.set(sameDomain[i], await resp.text());
      } catch {
        /* ignore */
      }
    }),
  );

  const classified: ClassifiedUrl[] = sameDomain.map((url) => {
    const html = htmlCache.get(url);
    const pageType = html
      ? classifyByHtml(html, url, hostname)
      : classifyByUrlPattern(url, hostname);
    return { url, pageType };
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
      pageTypeDistribution: distribution,
      totalPages: classified.length,
    })
    .where(eq(siteAnalyses.id, siteAnalysisId));
}

function extractSitemapRefs(robotsTxt: string, base: string): string[] {
  const refs = Array.from(robotsTxt.matchAll(/^\s*sitemap:\s*(\S+)/gim)).map((m) => m[1]);
  if (refs.length > 0) return refs;
  return [new URL('/sitemap.xml', base).toString()];
}

function belongsToHost(url: string, hostname: string): boolean {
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

  const discovered = (row.discoveredUrls as ClassifiedUrl[]) ?? [];
  const byUrl = new Map(discovered.map((d) => [d.url, d]));
  const chosen: ClassifiedUrl[] = [];
  for (const url of selectedUrls) {
    const entry = byUrl.get(url);
    if (entry) chosen.push(entry);
  }

  const sampled = sampleUrls(chosen, planCap);

  await db
    .update(siteAnalyses)
    .set({
      status: 'queued',
      selectedUrls: chosen,
      sampledUrls: sampled,
      totalPages: sampled.length,
      startedAt: new Date(),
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
