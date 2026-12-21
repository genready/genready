/**
 * How Listen searches each source (phase 3d): the Reddit discover by keyword of Bright Data, and
 * Google through the Bright Data SERP API (the Reddit fallback and X). Pure: no database, so the
 * probe script sends exactly what production sends.
 */
import {
  LISTEN_TOPICS,
  REDDIT_POSTS_PER_TOPIC,
  X_POSTS_PER_TOPIC,
  redditThreadKey,
  xStatusKey,
  type ListenSource,
} from '../../../shared/listen';

export interface SerpSource {
  site: string;
  /** Links kept for one keyword. */
  perKeyword: number;
  /** Links kept for all the keywords of a job. */
  total: number;
  /** The normalized link of a thread (Reddit) or a status (X), else null. */
  key: (url: string) => string | null;
}

/**
 * Google's past week (tbs=qdr:w, set by the adapter) means indexed in the last week, not posted:
 * keepPost checks the post date.
 */
export const SERP_SOURCES: Record<ListenSource, SerpSource> = {
  reddit: {
    site: 'reddit.com',
    perKeyword: REDDIT_POSTS_PER_TOPIC,
    total: LISTEN_TOPICS * REDDIT_POSTS_PER_TOPIC,
    key: redditThreadKey,
  },
  x: {
    site: 'x.com',
    perKeyword: X_POSTS_PER_TOPIC,
    total: LISTEN_TOPICS * X_POSTS_PER_TOPIC,
    key: xStatusKey,
  },
};

/**
 * The Google query of one keyword: `site:<site> <keyword>`. No quotes: the probe of 2026-12-21
 * found that a quoted phrase gave 0 results. Double quotes inside the keyword are removed.
 */
export function serpQuery(source: ListenSource, keyword: string): string {
  const plain = keyword.replace(/"/g, '').replace(/\s+/g, ' ').trim();
  return `site:${SERP_SOURCES[source].site} ${plain}`;
}

/**
 * The input of the Reddit discover by keyword for one keyword: 9 posts of the past week. The probe
 * of 2026-12-21 found `date` required (without it the trigger answers 400).
 */
export function keywordInput(keyword: string): {
  keyword: string;
  date: string;
  num_of_posts: number;
} {
  return { keyword, date: 'Past week', num_of_posts: REDDIT_POSTS_PER_TOPIC };
}
