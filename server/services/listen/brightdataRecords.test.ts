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
    expect(posts).toHaveLength(3);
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
      // A collect by URL has no keyword: the SERP ref knows it.
      keyword: null,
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

  it('reads locked_post as the locked flag, and the old names too', () => {
    const posts = parseRedditPosts(fixture('reddit-posts'));
    expect(posts.map((p) => p.locked)).toEqual([false, true, false]);
    const [old] = parseRedditPosts([
      { url: 'https://www.reddit.com/r/a/comments/x5/t/', is_locked: true },
    ]);
    expect(old.locked).toBe(true);
    const [off] = parseRedditPosts([
      { url: 'https://www.reddit.com/r/a/comments/x6/t/', locked_post: false },
    ]);
    expect(off.locked).toBe(false);
  });

  it('reads archived as the string "false" or "true"', () => {
    const posts = parseRedditPosts(fixture('reddit-posts'));
    expect(posts.map((p) => p.archived)).toEqual([false, false, true]);
  });

  it('reads a null description as no text', () => {
    expect(parseRedditPosts(fixture('reddit-posts'))[2].text).toBe('');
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

  it('the fixtures hold no author field', () => {
    for (const name of ['reddit-posts', 'reddit-comments', 'x-posts']) {
      const json = JSON.stringify(fixture(name));
      for (const field of ['user_posted', 'author_icon', 'user_id', 'author']) {
        expect(json).not.toContain(`"${field}"`);
      }
    }
  });

  it('returns only the known fields, so no author can reach the output', () => {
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

  it('reads the keyword of a discover by keyword from discovery_input, as the probe found it', () => {
    const url = 'https://www.reddit.com/r/SEO/comments/1ynw42d/a_post/';
    // The real shape (probe of 2026-12-21): input holds the post URL, discovery_input the keyword.
    const real = {
      url,
      input: { url },
      discovery_input: { keyword: 'chatgpt seo', date: 'Past week', num_of_posts: 9, sort_by: '' },
    };
    const [fromDiscovery, both, fromInput, urlInput, none] = parseRedditPosts([
      real,
      { url, input: { keyword: 'other words' }, discovery_input: { keyword: 'chatgpt seo' } },
      { url, input: { keyword: 'crm tools' } },
      // A collect by URL has an input without a keyword.
      { url, input: { url } },
      { url },
    ]);
    expect(fromDiscovery.keyword).toBe('chatgpt seo');
    // discovery_input comes first; input.keyword is the fallback.
    expect(both.keyword).toBe('chatgpt seo');
    expect(fromInput.keyword).toBe('crm tools');
    expect(urlInput.keyword).toBeNull();
    expect(none.keyword).toBeNull();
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
    expect(comments[0].url).toBe('https://www.reddit.com/r/SEO/comments/1abc123/comment/c1/');
    expect(comments[1].score).toBe(9);
    for (const c of comments)
      expect(Object.keys(c).sort()).toEqual(['postUrl', 'score', 'text', 'url']);
  });
});

describe('parseSerpLinks', () => {
  it('returns only the organic links', () => {
    expect(parseSerpLinks(fixture('serp'))).toEqual([
      'https://www.reddit.com/r/SEO/comments/1abc123/does_llmstxt_help_with_ai_citations/',
      'https://x.com/fixture_account/status/1868000000000000001',
    ]);
  });

  it('skips relative links such as /goto redirects', () => {
    expect(
      parseSerpLinks({
        organic: [
          { link: '/goto?url=https%3A%2F%2Fwww.reddit.com%2Fr%2Fa%2Fcomments%2Fx1%2F' },
          { link: 'goto?url=abc' },
          { link: 'https://www.reddit.com/r/a/comments/x1/t/' },
        ],
      }),
    ).toEqual(['https://www.reddit.com/r/a/comments/x1/t/']);
  });

  it('returns an empty list for a result without organic links', () => {
    expect(parseSerpLinks({})).toEqual([]);
    expect(parseSerpLinks(null)).toEqual([]);
    expect(parseSerpLinks({ organic: 'x' })).toEqual([]);
  });
});
