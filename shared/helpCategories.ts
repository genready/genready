import { z } from 'zod';

/**
 * The help center's categories: a closed set, stored per article in
 * articles.help_category.
 *
 * /help groups articles by this column. It used to hardcode a slug list per
 * topic, which silently hid every article nobody remembered to add. With the
 * category stored on the article and a catch-all bucket for anything
 * unassigned, an article can be badly filed but never invisible.
 *
 * Order in this array is display order. Ids are persisted, so rename a title
 * freely but never change an id without migrating the rows that hold it.
 */
export const HELP_CATEGORIES = [
  {
    id: 'getting-started',
    title: 'Getting started',
    description: 'Read your report and learn how AI crawlers see your site',
  },
  {
    id: 'crawlability',
    title: 'Crawlability & access',
    description: 'Whether AI bots can reach your pages: robots.txt, firewalls, sitemaps, speed',
  },
  {
    id: 'javascript-rendering',
    title: 'JavaScript rendering',
    description: 'Content that only appears after JavaScript runs, and how to fix it',
  },
  {
    id: 'machine-readable',
    title: 'Machine-readable signals',
    description: 'llms.txt, structured data, and metadata that tell AI what a page is',
  },
  {
    id: 'agent-readiness',
    title: 'Agent readiness',
    description: 'Protocols that let AI agents discover and use your site',
  },
  {
    id: 'content-structure',
    title: 'Content structure',
    description: 'Headings, tables, lists, and length: how AI parses a page',
  },
  {
    id: 'content-substance',
    title: 'Content substance',
    description: 'Density, facts, focus, originality, and tone: what makes content citable',
  },
  {
    id: 'trust-authority',
    title: 'Trust & authority',
    description: 'Evidence, sources, and authorship that make AI trust a page',
  },
  {
    id: 'freshness',
    title: 'Freshness',
    description: 'How AI judges whether content is current',
  },
  {
    id: 'using-genready',
    title: 'Using GenReady',
    description: 'Domains, scheduled scans, the API, and your account',
  },
  {
    id: 'troubleshooting',
    title: 'Troubleshooting',
    description: 'Errors, reports that will not load, and other problems',
  },
] as const;

export type HelpCategory = (typeof HELP_CATEGORIES)[number];
export type HelpCategoryId = HelpCategory['id'];

const HELP_CATEGORY_IDS = HELP_CATEGORIES.map((c) => c.id) as [HelpCategoryId, ...HelpCategoryId[]];

export const helpCategoryIdSchema = z.enum(HELP_CATEGORY_IDS);

export function isHelpCategoryId(value: unknown): value is HelpCategoryId {
  return helpCategoryIdSchema.safeParse(value).success;
}

/** The fields grouping needs. Structural, so client and server types both fit. */
export interface GroupableHelpArticle {
  title: string;
  helpCategory?: string | null;
  helpOrder?: number | null;
}

export interface HelpCategoryGroup<T extends GroupableHelpArticle> {
  category: HelpCategory;
  articles: T[];
}

export interface GroupedHelpArticles<T extends GroupableHelpArticle> {
  groups: HelpCategoryGroup<T>[];
  /**
   * Articles with no category, or one this build does not know (a row written
   * by a newer deploy, or by hand). Always rendered, so nothing disappears.
   */
  uncategorized: T[];
}

function byOrderThenTitle(a: GroupableHelpArticle, b: GroupableHelpArticle): number {
  return (a.helpOrder ?? 0) - (b.helpOrder ?? 0) || a.title.localeCompare(b.title);
}

/**
 * Group articles into categories in display order. Empty categories are
 * dropped, so a category can be defined before its first article ships.
 */
export function groupHelpArticles<T extends GroupableHelpArticle>(
  articles: readonly T[],
): GroupedHelpArticles<T> {
  const buckets = new Map<string, T[]>();
  const uncategorized: T[] = [];

  for (const article of articles) {
    if (isHelpCategoryId(article.helpCategory)) {
      const bucket = buckets.get(article.helpCategory) ?? [];
      buckets.set(article.helpCategory, [...bucket, article]);
    } else {
      uncategorized.push(article);
    }
  }

  const groups = HELP_CATEGORIES.flatMap((category) => {
    const bucket = buckets.get(category.id);
    return bucket ? [{ category, articles: [...bucket].sort(byOrderThenTitle) }] : [];
  });

  return { groups, uncategorized: [...uncategorized].sort(byOrderThenTitle) };
}

export function getHelpCategory(id: string | null | undefined): HelpCategory | null {
  return HELP_CATEGORIES.find((c) => c.id === id) ?? null;
}

export interface HelpNeighbors<T> {
  /** Null when the article has no (known) category. */
  category: HelpCategory | null;
  /** Every article in the same category, in display order, including this one. */
  siblings: T[];
  previous: T | null;
  next: T | null;
}

/**
 * Where an article sits in the help center: its category and the articles
 * before and after it. Uses the same grouping and ordering as /help, so the
 * article page's "In this section" list and prev/next links match the index.
 */
export function getHelpNeighbors<T extends GroupableHelpArticle & { slug: string }>(
  articles: readonly T[],
  slug: string,
): HelpNeighbors<T> {
  const { groups } = groupHelpArticles(articles);
  const group = groups.find((g) => g.articles.some((a) => a.slug === slug));
  if (!group) return { category: null, siblings: [], previous: null, next: null };

  const index = group.articles.findIndex((a) => a.slug === slug);
  return {
    category: group.category,
    siblings: group.articles,
    previous: group.articles[index - 1] ?? null,
    next: group.articles[index + 1] ?? null,
  };
}
