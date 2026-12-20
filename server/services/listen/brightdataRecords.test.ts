import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  parseRedditComments,
  parseRedditPosts,
  parseSerpLinks,
  parseXPosts,
} from './brightdataRecords';

function fixture(name: string): unknown {
  return JSON.parse(readFileSync(new URL(`./fixtures/${name}.json`, import.meta.url), 'utf8'));
}

describe('parseRedditPosts', () => {
  it('keeps the valid records and drops the one without a url', () => {
    const posts = parseRedditPosts(fixture('reddit-posts'));
    expect(posts).toHaveLength(2);
    expect(posts[0]).toMatchObject({
      source: 'reddit',
      url: 'https://www.reddit.com/r/SEO/comments/1abc123/does_llmstxt_help_with_ai_citations/',
      community: 'SEO',
      title: 'Does llms.txt help with AI citations?',
      score: 52,
      comments: 14,
      removed: false,
      locked: false,
      archived: false,
      nsfw: false,
      keyword: 'llms.txt',
    });
    expect(posts[0].postedAt?.toISOString()).toBe('2026-12-16T09:30:00.000Z');
    expect(posts[0].links).toEqual(['https://llmstxt.org/']);
  });

  it('reads numbers that come as strings', () => {
    const posts = parseRedditPosts(fixture('reddit-posts'));
    expect(posts[1].comments).toBe(12);
    expect(posts[1].score).toBe(230);
    expect(posts[1].locked).toBe(true);
  });

  it('marks a removed or deleted post', () => {
    const posts = parseRedditPosts(fixture('reddit-posts'));
    expect(posts[1].removed).toBe(true);
    expect(posts[1].text).toBe('');
    const [flag] = parseRedditPosts([
      { url: 'https://www.reddit.com/r/a/comments/x1/t/', title: 't', is_removed: true },
    ]);
    expect(flag.removed).toBe(true);
    const [deleted] = parseRedditPosts([
      { url: 'https://www.reddit.com/r/a/comments/x2/t/', description: ' [deleted] ' },
    ]);
    expect(deleted.removed).toBe(true);
  });

  it('never copies an author into the output', () => {
    const json = JSON.stringify(parseRedditPosts(fixture('reddit-posts')));
    expect(json).not.toContain('fixture_author');
    for (const post of parseRedditPosts(fixture('reddit-posts'))) {
      expect(Object.keys(post).sort()).toEqual(
        [
          'archived',
          'comments',
          'community',
          'keyword',
          'links',
          'locked',
          'nsfw',
          'postedAt',
          'removed',
          'score',
          'source',
          'text',
          'title',
          'url',
        ].sort(),
      );
    }
  });

  it('accepts field-name variants', () => {
    const [post] = parseRedditPosts([
      {
        url: 'https://www.reddit.com/r/a/comments/x3/t/',
        selftext: 'Body',
        score: '7',
        number_of_comments: 2,
        subreddit: 'a',
        created_at: '2026-12-18T00:00:00Z',
        over_18: true,
      },
    ]);
    expect(post).toMatchObject({ text: 'Body', score: 7, comments: 2, community: 'a', nsfw: true });
    expect(post.postedAt).toBeInstanceOf(Date);
  });

  it('stores the community without a leading r/, in any case', () => {
    const posts = parseRedditPosts(
      ['r/SEO', 'R/seo', 'SEO', 'r/', ' r/marketing '].map((community_name, i) => ({
        url: `https://www.reddit.com/r/a/comments/c${i}/t/`,
        community_name,
      })),
    );
    expect(posts.map((p) => p.community)).toEqual(['SEO', 'seo', 'SEO', null, 'marketing']);
  });

  it('returns an empty list for input that is not a list', () => {
    expect(parseRedditPosts(null)).toEqual([]);
    expect(parseRedditPosts('x')).toEqual([]);
    expect(parseRedditPosts({ error: 'bad' })).toEqual([]);
    expect(parseRedditPosts([1, null, 'a'])).toEqual([]);
  });

  it('gives null for a date that cannot be read', () => {
    const [post] = parseRedditPosts([
      { url: 'https://www.reddit.com/r/a/comments/x4/t/', date_posted: 'not a date' },
    ]);
    expect(post.postedAt).toBeNull();
  });
});

describe('parseXPosts', () => {
  it('reads posts, drops the record without a url, and never reads the author', () => {
    const posts = parseXPosts(fixture('x-posts'));
    expect(posts).toHaveLength(1);
    expect(posts[0]).toMatchObject({
      source: 'x',
      url: 'https://x.com/fixture_account/status/1868000000000000001',
      community: null,
      title: null,
      score: 120,
      comments: 18,
      removed: false,
      keyword: null,
    });
    expect(posts[0].links).toEqual(['https://example.com/llms-test']);
    expect(JSON.stringify(posts)).not.toContain('user_posted');
  });
});

describe('parseRedditComments', () => {
  it('keeps comments with a post url and a text', () => {
    const comments = parseRedditComments(fixture('reddit-comments'));
    expect(comments).toHaveLength(2);
    expect(comments[0]).toMatchObject({
      postUrl: 'https://www.reddit.com/r/SEO/comments/1abc123/does_llmstxt_help_with_ai_citations/',
      score: 31,
    });
    expect(comments[1].score).toBe(9);
    expect(JSON.stringify(comments)).not.toContain('fixture_author');
  });
});

describe('parseSerpLinks', () => {
  it('returns only the organic links', () => {
    expect(parseSerpLinks(fixture('serp'))).toEqual([
      'https://www.reddit.com/r/SEO/comments/1abc123/does_llmstxt_help_with_ai_citations/',
      'https://x.com/fixture_account/status/1868000000000000001',
    ]);
  });

  it('returns an empty list for a result without organic links', () => {
    expect(parseSerpLinks({})).toEqual([]);
    expect(parseSerpLinks(null)).toEqual([]);
    expect(parseSerpLinks({ organic: 'x' })).toEqual([]);
  });
});
