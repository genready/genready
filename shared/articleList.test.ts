import { ARTICLE_LIST_LIMIT, articleListUrl, parseArticleListLimit } from './articleList';

describe('parseArticleListLimit', () => {
  it('falls back to 20 when missing or invalid', () => {
    expect(parseArticleListLimit(undefined)).toBe(20);
    expect(parseArticleListLimit('abc')).toBe(20);
    expect(parseArticleListLimit('0')).toBe(20);
    expect(parseArticleListLimit('-5')).toBe(20);
    expect(parseArticleListLimit(['50'])).toBe(20);
  });

  it('honours a valid limit and clamps anything above the ceiling', () => {
    expect(parseArticleListLimit('50')).toBe(50);
    expect(parseArticleListLimit(String(ARTICLE_LIST_LIMIT))).toBe(ARTICLE_LIST_LIMIT);
    expect(parseArticleListLimit('100000')).toBe(ARTICLE_LIST_LIMIT);
  });
});

describe('articleListUrl', () => {
  it('requests the whole category, not the API default page of 20', () => {
    const limit = new URL(articleListUrl('help'), 'http://x').searchParams.get('limit');
    expect(parseArticleListLimit(limit)).toBe(ARTICLE_LIST_LIMIT);
    expect(articleListUrl('blog')).toContain('category=blog');
  });
});
