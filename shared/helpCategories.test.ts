import {
  HELP_CATEGORIES,
  getHelpCategory,
  getHelpNeighbors,
  groupHelpArticles,
  isHelpCategoryId,
} from './helpCategories';

const article = (title: string, helpCategory: string | null, helpOrder = 0) => ({
  title,
  helpCategory,
  helpOrder,
});

describe('groupHelpArticles', () => {
  it('groups articles in category display order, skipping empty categories', () => {
    const { groups } = groupHelpArticles([
      article('Errors', 'troubleshooting'),
      article('Scores', 'getting-started'),
      article('Sitemap', 'crawlability'),
    ]);
    expect(groups.map((g) => g.category.id)).toEqual([
      'getting-started',
      'crawlability',
      'troubleshooting',
    ]);
  });

  it('sorts within a category by order, then title', () => {
    const { groups } = groupHelpArticles([
      article('Zeta', 'freshness', 10),
      article('Beta', 'freshness', 20),
      article('Alpha', 'freshness', 20),
    ]);
    expect(groups[0].articles.map((a) => a.title)).toEqual(['Zeta', 'Alpha', 'Beta']);
  });

  it('keeps uncategorised and unknown-category articles instead of dropping them', () => {
    const result = groupHelpArticles([
      article('No category', null),
      article('From a newer deploy', 'not-a-category'),
      article('Filed', 'freshness'),
    ]);
    expect(result.uncategorized.map((a) => a.title)).toEqual([
      'From a newer deploy',
      'No category',
    ]);
    const total =
      result.uncategorized.length + result.groups.reduce((n, g) => n + g.articles.length, 0);
    expect(total).toBe(3);
  });

  it('does not mutate its input', () => {
    const input = [article('B', 'freshness', 2), article('A', 'freshness', 1)];
    const snapshot = input.map((a) => a.title);
    groupHelpArticles(input);
    expect(input.map((a) => a.title)).toEqual(snapshot);
  });
});

describe('isHelpCategoryId', () => {
  it('accepts every defined id and rejects anything else', () => {
    for (const c of HELP_CATEGORIES) expect(isHelpCategoryId(c.id)).toBe(true);
    expect(isHelpCategoryId('Getting started')).toBe(false);
    expect(isHelpCategoryId(null)).toBe(false);
    expect(isHelpCategoryId(undefined)).toBe(false);
  });
});

describe('getHelpNeighbors', () => {
  const articles = [
    { slug: 'c', title: 'C', helpCategory: 'freshness', helpOrder: 30 },
    { slug: 'a', title: 'A', helpCategory: 'freshness', helpOrder: 10 },
    { slug: 'b', title: 'B', helpCategory: 'freshness', helpOrder: 20 },
    { slug: 'x', title: 'X', helpCategory: 'crawlability', helpOrder: 10 },
    { slug: 'loose', title: 'Loose', helpCategory: null, helpOrder: 0 },
  ];

  it('returns the category, its articles in display order, and the neighbours', () => {
    const n = getHelpNeighbors(articles, 'b');
    expect(n.category?.id).toBe('freshness');
    expect(n.siblings.map((a) => a.slug)).toEqual(['a', 'b', 'c']);
    expect(n.previous?.slug).toBe('a');
    expect(n.next?.slug).toBe('c');
  });

  it('has no previous at the start and no next at the end', () => {
    expect(getHelpNeighbors(articles, 'a').previous).toBeNull();
    expect(getHelpNeighbors(articles, 'c').next).toBeNull();
  });

  it('returns an empty result for uncategorised or unknown articles', () => {
    for (const slug of ['loose', 'missing']) {
      expect(getHelpNeighbors(articles, slug)).toEqual({
        category: null,
        siblings: [],
        previous: null,
        next: null,
      });
    }
  });
});

describe('getHelpCategory', () => {
  it('finds a category by id and returns null otherwise', () => {
    expect(getHelpCategory('freshness')?.title).toBe('Freshness');
    expect(getHelpCategory('nope')).toBeNull();
    expect(getHelpCategory(null)).toBeNull();
  });
});
