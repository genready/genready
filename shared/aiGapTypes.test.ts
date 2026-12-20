import { describe, it, expect } from 'vitest';
import { briefContentSchema } from './aiGapTypes';

const article = {
  kind: 'article',
  summary: 'A page that lists tools.',
  whyItMatters: 'AI answers cite it.',
  listsNow: ['Tool A', 'Tool B'],
  offer: ['A free trial'],
  pitch: { subject: 'Your page on tools', body: 'Hello, a short note.' },
};
const platform = {
  kind: 'platform',
  summary: 'A video site.',
  whyItMatters: 'AI answers cite it.',
  ideas: [
    { title: 'Idea 1', points: ['a', 'b'] },
    { title: 'Idea 2', points: ['a'] },
    { title: 'Idea 3', points: ['a'] },
  ],
};
const ownSite = {
  kind: 'own_site',
  summary: 'Your site lacks a page.',
  whyItMatters: 'AI answers cite others.',
  questions: ['What is it?'],
  coveredByOthers: ['Price'],
  outline: ['Intro', 'Price'],
};

describe('briefContentSchema', () => {
  it.each([
    ['article', article],
    ['platform', platform],
    ['own_site', ownSite],
  ])('parses a valid %s brief', (_name, value) => {
    expect(briefContentSchema.safeParse(value).success).toBe(true);
  });

  it('accepts a pitch body of 1000 characters and rejects 1001', () => {
    const withBody = (body: string) => ({ ...article, pitch: { ...article.pitch, body } });
    expect(briefContentSchema.safeParse(withBody('a'.repeat(1000))).success).toBe(true);
    expect(briefContentSchema.safeParse(withBody('a'.repeat(1001))).success).toBe(false);
  });

  it('keeps the pitch subject and the other strings at 600 characters', () => {
    const subject = { ...article, pitch: { ...article.pitch, subject: 'a'.repeat(601) } };
    expect(briefContentSchema.safeParse(subject).success).toBe(false);
    const listItem = { ...article, offer: ['a'.repeat(601)] };
    expect(briefContentSchema.safeParse(listItem).success).toBe(false);
  });

  it('rejects a platform brief with 2 ideas', () => {
    const bad = { ...platform, ideas: platform.ideas.slice(0, 2) };
    expect(briefContentSchema.safeParse(bad).success).toBe(false);
  });

  it('rejects a summary of 601 characters and accepts 600', () => {
    expect(briefContentSchema.safeParse({ ...article, summary: 'a'.repeat(601) }).success).toBe(
      false,
    );
    expect(briefContentSchema.safeParse({ ...article, summary: 'a'.repeat(600) }).success).toBe(
      true,
    );
  });

  it('rejects a list of 11 items', () => {
    const bad = { ...ownSite, outline: Array.from({ length: 11 }, () => 'x') };
    expect(briefContentSchema.safeParse(bad).success).toBe(false);
  });

  it('rejects an unknown kind', () => {
    expect(briefContentSchema.safeParse({ ...article, kind: 'other' }).success).toBe(false);
  });
});

describe('briefContentSchema listen kinds', () => {
  const thread = {
    kind: 'listen_thread',
    summary: 'A thread about tools.',
    missing: ['Pricing'],
    points: ['Point one', 'Point two', 'Point three'],
    rulesUrl: null,
    norms: ['No links', 'Be brief', 'Stay on topic'],
  };
  const topic = {
    kind: 'listen_topic',
    summary: 'People ask about it.',
    whyItMatters: 'Many threads.',
    questions: ['What is it?'],
    outline: ['Intro'],
  };

  it('parses a valid listen_thread with 3 points and 3 norms', () => {
    expect(briefContentSchema.safeParse(thread).success).toBe(true);
    expect(
      briefContentSchema.safeParse({
        ...thread,
        rulesUrl: 'https://www.reddit.com/r/saas/about/rules',
      }).success,
    ).toBe(true);
  });

  it('rejects a listen_thread with 2 points or 6 points', () => {
    expect(briefContentSchema.safeParse({ ...thread, points: ['a', 'b'] }).success).toBe(false);
    expect(
      briefContentSchema.safeParse({ ...thread, points: ['a', 'b', 'c', 'd', 'e', 'f'] }).success,
    ).toBe(false);
    expect(
      briefContentSchema.safeParse({ ...thread, points: ['a', 'b', 'c', 'd', 'e'] }).success,
    ).toBe(true);
  });

  it('rejects a point of 401 characters and a listen_thread without 3 norms', () => {
    expect(
      briefContentSchema.safeParse({ ...thread, points: ['a'.repeat(401), 'b', 'c'] }).success,
    ).toBe(false);
    expect(briefContentSchema.safeParse({ ...thread, norms: ['a', 'b'] }).success).toBe(false);
  });

  it('parses a valid listen_topic', () => {
    expect(briefContentSchema.safeParse(topic).success).toBe(true);
  });
});
