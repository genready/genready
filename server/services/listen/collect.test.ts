import { describe, expect, it, vi } from 'vitest';

vi.mock('../../db', () => ({ pool: { query: vi.fn(), connect: vi.fn() } }));
vi.mock('../opsAlert', () => ({ sendOpsAlert: vi.fn() }));

import { keepPost } from './collect';
import type { ListenPost } from './brightdataRecords';

const now = new Date('2026-12-20T12:00:00Z');
const day = 86_400_000;

function post(over: Partial<ListenPost> = {}): ListenPost {
  return {
    source: 'reddit',
    url: 'https://www.reddit.com/r/SEO/comments/1abc123/a_post/',
    community: 'SEO',
    title: 'A post',
    text: 'Some text',
    score: 10,
    comments: 3,
    postedAt: new Date(now.getTime() - 2 * day),
    removed: false,
    locked: false,
    archived: false,
    nsfw: false,
    keyword: 'crm',
    links: [],
    ...over,
  };
}

describe('keepPost', () => {
  it('keeps a fresh discovered post', () => {
    expect(keepPost(post(), 'acme.com', now, false)).toBe(true);
  });

  it('drops a discovered post older than 7 days, and one without a date', () => {
    const old = post({ postedAt: new Date(now.getTime() - 8 * day) });
    expect(keepPost(old, 'acme.com', now, false)).toBe(false);
    expect(keepPost(post({ postedAt: null }), 'acme.com', now, false)).toBe(false);
  });

  it('keeps an old post when AI cites its thread', () => {
    const old = post({ postedAt: new Date(now.getTime() - 8 * day) });
    expect(keepPost(old, 'acme.com', now, true)).toBe(true);
    expect(keepPost(post({ postedAt: null }), 'acme.com', now, true)).toBe(true);
  });

  it('drops a removed, locked, archived or nsfw post, also when cited', () => {
    for (const flag of ['removed', 'locked', 'archived', 'nsfw'] as const) {
      expect(keepPost(post({ [flag]: true }), 'acme.com', now, true)).toBe(false);
    }
  });

  it('treats a Reddit post older than 180 days as archived, also when cited', () => {
    const at = (days: number) => post({ postedAt: new Date(now.getTime() - days * day) });
    expect(keepPost(at(181), 'acme.com', now, true)).toBe(false);
    expect(keepPost(at(179), 'acme.com', now, true)).toBe(true);
    // A post on X has no archive.
    expect(keepPost({ ...at(400), source: 'x' }, 'acme.com', now, true)).toBe(true);
  });

  it('drops a post that links to the site or one of its subdomains', () => {
    expect(keepPost(post({ links: ['https://blog.acme.com/x'] }), 'acme.com', now, false)).toBe(
      false,
    );
    expect(keepPost(post({ links: ['https://acme.com'] }), 'acme.com', now, true)).toBe(false);
    expect(
      keepPost(post({ links: ['https://notacme.com/x', 'not a url'] }), 'acme.com', now, false),
    ).toBe(true);
  });
});
