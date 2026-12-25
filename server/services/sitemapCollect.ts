/**
 * Reading a site's sitemaps into a URL list, with a hard cap.
 *
 * The cap used to be checked only between top-level sitemaps. A sitemap
 * index expands into up to 50 child sitemaps, and The Verge's archive index
 * gave 50,359 URLs against a 20,000 cap. Opening that run's curation page
 * pushed the server past its 900 MB memory limit and PM2 restarted it.
 * The cap now holds inside the index too.
 */
import type { FetchResult } from '../utils/crawlFetchers';
import { extractSitemapUrls, isSitemapIndex, type SitemapEntry } from './sitemapParser';

export type SitemapFetcher = (
  url: string,
) => Promise<Pick<FetchResult, 'content'> & Partial<Pick<FetchResult, 'status'>>>;

/** Child sitemaps read per index. */
export const MAX_CHILD_SITEMAPS = 50;

export async function collectSitemapEntries(
  sitemapUrls: string[],
  fetchSitemap: SitemapFetcher,
  cap: number,
): Promise<{
  entries: Map<string, SitemapEntry>;
  sourceByUrl: Map<string, string>;
  /** We got no answer for at least one sitemap. That is not the same as a missing one. */
  unread: boolean;
}> {
  const entries = new Map<string, SitemapEntry>();
  const sourceByUrl = new Map<string, string>();
  let unread = false;
  const read = async (url: string) => {
    const { content, status } = await fetchSitemap(url);
    if (status === 'error') unread = true;
    return content;
  };
  const full = () => entries.size >= cap;
  const add = (list: SitemapEntry[], source: string) => {
    for (const e of list) {
      if (full()) return;
      if (!entries.has(e.url)) {
        entries.set(e.url, e);
        sourceByUrl.set(e.url, source);
      }
    }
  };

  for (const smUrl of sitemapUrls) {
    if (full()) break;
    const content = await read(smUrl);
    if (!content) continue;
    if (isSitemapIndex(content)) {
      for (const child of extractSitemapUrls(content).sitemapUrls.slice(0, MAX_CHILD_SITEMAPS)) {
        if (full()) break;
        const childContent = await read(child);
        if (childContent) add(extractSitemapUrls(childContent).entries, child);
      }
    } else {
      add(extractSitemapUrls(content).entries, smUrl);
    }
  }
  return { entries, sourceByUrl, unread };
}
