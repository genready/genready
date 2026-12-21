import { describe, expect, it } from 'vitest';
import { SERP_SOURCES, keywordInput, serpQuery } from './serpSources';

describe('serpQuery', () => {
  it('searches the site of the source for the keyword, without quotes', () => {
    expect(serpQuery('reddit', 'crm tools')).toBe('site:reddit.com crm tools');
    expect(serpQuery('x', 'crm tools')).toBe('site:x.com crm tools');
  });

  it('removes double quotes inside the keyword', () => {
    expect(serpQuery('reddit', '"chatgpt" seo')).toBe('site:reddit.com chatgpt seo');
    expect(serpQuery('x', 'a "b" c')).toBe('site:x.com a b c');
  });
});

describe('SERP_SOURCES', () => {
  it('keeps 9 Reddit threads per keyword and 90 in all, 6 X posts per keyword and 60 in all', () => {
    expect(SERP_SOURCES.reddit).toMatchObject({ perKeyword: 9, total: 90 });
    expect(SERP_SOURCES.x).toMatchObject({ perKeyword: 6, total: 60 });
  });

  it('normalizes a link to a thread or a status, else null', () => {
    expect(SERP_SOURCES.reddit.key('https://www.reddit.com/r/a/comments/x1/t/')).toBe(
      'https://www.reddit.com/r/a/comments/x1/',
    );
    expect(SERP_SOURCES.reddit.key('https://www.reddit.com/r/a/')).toBeNull();
    expect(SERP_SOURCES.x.key('https://twitter.com/me/status/5')).toBe('https://x.com/me/status/5');
    expect(SERP_SOURCES.x.key('https://x.com/me')).toBeNull();
  });
});

describe('keywordInput', () => {
  it('asks for 9 posts of the past week; date is required by Bright Data', () => {
    expect(keywordInput('crm tools')).toEqual({
      keyword: 'crm tools',
      date: 'Past week',
      num_of_posts: 9,
    });
  });
});
