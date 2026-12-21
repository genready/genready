import { describe, it, expect } from 'vitest';
import { redditThreadKey, redditCommentId, xStatusKey } from './listen';
import { tabOf, isListenKind } from './aiGaps';

describe('listen url keys', () => {
  it('redditThreadKey keeps the thread and drops the slug, the comment and the host variant', () => {
    expect(
      redditThreadKey('https://old.reddit.com/r/SaaS/comments/1Abc2d/some_title/kx9z1/?utm=1'),
    ).toBe('https://www.reddit.com/r/saas/comments/1abc2d/');
    expect(redditThreadKey('https://reddit.com/r/saas/s/AbCdEf')).toBeNull();
    expect(redditThreadKey('https://example.com/r/saas/comments/1abc2d/')).toBeNull();
  });

  it('redditThreadKey accepts every reddit host and a bare thread link', () => {
    const want = 'https://www.reddit.com/r/saas/comments/1abc2d/';
    expect(redditThreadKey('https://new.reddit.com/r/saas/comments/1abc2d')).toBe(want);
    expect(redditThreadKey('https://reddit.com/r/saas/comments/1abc2d/title/')).toBe(want);
    expect(redditThreadKey('not a url')).toBeNull();
  });

  it('redditCommentId reads the comment of a permalink only', () => {
    expect(redditCommentId('https://www.reddit.com/r/saas/comments/1abc2d/t/kx9z1/')).toBe('kx9z1');
    expect(redditCommentId('https://www.reddit.com/r/saas/comments/1abc2d/t/')).toBeNull();
  });

  it('xStatusKey accepts x.com and twitter.com status links', () => {
    expect(xStatusKey('https://twitter.com/Ann/status/123?s=20')).toBe(
      'https://x.com/ann/status/123',
    );
    expect(xStatusKey('https://mobile.twitter.com/Ann/status/123')).toBe(
      'https://x.com/ann/status/123',
    );
    expect(xStatusKey('https://x.com/ann')).toBeNull();
    expect(xStatusKey('https://example.com/ann/status/1')).toBeNull();
  });
});

describe('listen kinds', () => {
  it('tabOf puts listen cards in the Post here and Write your own page tabs', () => {
    expect(tabOf('listen_thread')).toBe('platform');
    expect(tabOf('listen_topic')).toBe('own_site');
    expect(tabOf('article')).toBe('article');
    expect(tabOf('platform')).toBe('platform');
    expect(tabOf('own_site')).toBe('own_site');
  });

  it('isListenKind is true for the two listen kinds only', () => {
    expect(isListenKind('listen_thread')).toBe(true);
    expect(isListenKind('listen_topic')).toBe(true);
    expect(isListenKind('platform')).toBe(false);
  });
});
