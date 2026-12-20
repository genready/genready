import { describe, expect, it } from 'vitest';
import {
  actionLabels,
  linkNoun,
  linkTitle,
  listenMeta,
  placeName,
  platformName,
  shortUrl,
} from './gap-places';

describe('platformName', () => {
  it('names the known platforms', () => {
    expect(platformName('youtube.com')).toBe('YouTube');
    expect(platformName('github.com')).toBe('GitHub');
    expect(platformName('x.com')).toBe('X');
    expect(platformName('producthunt.com')).toBe('Product Hunt');
  });

  it('shows the host of a platform it does not know', () => {
    expect(platformName('example.org')).toBe('example.org');
  });
});

describe('linkNoun', () => {
  it('names what the platform holds', () => {
    expect(linkNoun('youtube.com')).toBe('videos');
    expect(linkNoun('reddit.com')).toBe('threads');
    expect(linkNoun('quora.com')).toBe('questions');
    expect(linkNoun('example.org')).toBe('pages');
  });
});

describe('linkTitle', () => {
  it('keeps a real title', () => {
    expect(linkTitle('Best AI video editors in 2026', 'zapier.com')).toBe(
      'Best AI video editors in 2026',
    );
  });

  it('cuts the platform name from the end of the title', () => {
    expect(linkTitle('Which AI editor do you use? : r/VideoEditing', 'reddit.com')).toBe(
      'Which AI editor do you use?',
    );
    expect(linkTitle('Which AI editor do you use? - Reddit', 'reddit.com')).toBe(
      'Which AI editor do you use?',
    );
    expect(linkTitle('Is Descript good? - Quora', 'quora.com')).toBe('Is Descript good?');
    expect(linkTitle('My AI workflow | Medium', 'medium.com')).toBe('My AI workflow');
    expect(linkTitle('Editing with AI - YouTube', 'youtube.com')).toBe('Editing with AI');
  });

  it('cuts all the ends that real titles carry, also two in a row', () => {
    expect(
      linkTitle('Best AI tool to generate music? : r/ArtificialInteligence - Reddit', 'reddit.com'),
    ).toBe('Best AI tool to generate music?');
    expect(
      linkTitle('AI Tools for Legacy Refactoring | by Kostiantyn Gitko | Medium', 'medium.com'),
    ).toBe('AI Tools for Legacy Refactoring');
    expect(linkTitle('GitHub - msiric/autodocs: Keep docs in sync with code.', 'github.com')).toBe(
      'msiric/autodocs: Keep docs in sync with code.',
    );
    expect(
      linkTitle(
        'GitHub Copilot · Plans & pricing for every developer & team · GitHub',
        'github.com',
      ),
    ).toBe('GitHub Copilot · Plans & pricing for every developer & team');
  });

  it('drops link text that does not name the page', () => {
    expect(linkTitle('Visit HeyGen', 'heygen.com')).toBeNull();
    expect(linkTitle('Try Descript', 'descript.com')).toBeNull();
    expect(linkTitle('Explore more', 'otter.ai')).toBeNull();
    expect(linkTitle('Medium', 'medium.com')).toBeNull();
    expect(linkTitle('heygen.com', 'heygen.com')).toBeNull();
    expect(linkTitle('   ', 'zapier.com')).toBeNull();
    expect(linkTitle(null, 'zapier.com')).toBeNull();
  });
});

describe('shortUrl', () => {
  it('keeps the query, so two videos do not look the same', () => {
    expect(shortUrl('https://www.youtube.com/watch?v=abc')).toBe('youtube.com/watch?v=abc');
  });

  it('decodes the path and drops the protocol, www and the end slash', () => {
    expect(shortUrl('https://www.reddit.com/r/video/comments/1/caf%C3%A9/')).toBe(
      'reddit.com/r/video/comments/1/café',
    );
    expect(shortUrl('https://zapier.com/')).toBe('zapier.com');
  });

  it('cuts a long address at 70 characters', () => {
    const long = `https://example.com/${'a'.repeat(100)}`;
    const short = shortUrl(long);
    expect(short).toHaveLength(70);
    expect(short.endsWith('...')).toBe(true);
  });

  it('returns a text that is not a URL as it is', () => {
    expect(shortUrl('not a url')).toBe('not a url');
  });

  it('keeps a path that is not valid percent-encoding', () => {
    expect(shortUrl('https://example.com/100%')).toBe('example.com/100%');
  });
});

describe('placeName', () => {
  it('a platform shows its name', () => {
    expect(placeName({ kind: 'platform', host: 'youtube.com', title: null })).toBe('YouTube');
  });

  it('a page shows its title, else its host', () => {
    expect(placeName({ kind: 'article', host: 'zapier.com', title: 'Best AI tools' })).toBe(
      'Best AI tools',
    );
    expect(placeName({ kind: 'own_site', host: 'heygen.com', title: 'Visit HeyGen' })).toBe(
      'heygen.com',
    );
  });
});

describe('placeName for Listen', () => {
  it('a thread shows its post title, a topic shows its idea title', () => {
    expect(
      placeName({ kind: 'listen_thread', host: 'reddit.com', title: 'How do I track AI?' }),
    ).toBe('How do I track AI?');
    expect(placeName({ kind: 'listen_topic', host: '', title: 'Picking a tracker' })).toBe(
      'Picking a tracker',
    );
  });
});

describe('listenMeta', () => {
  const now = new Date('2026-12-20T12:00:00Z');
  const ago = (days: number) => new Date(now.getTime() - days * 86_400_000).toISOString();

  it('names the subreddit and the age in days', () => {
    expect(listenMeta({ source: 'reddit', community: 'saas', postedAt: ago(3) }, now)).toBe(
      'r/saas · 3 days ago',
    );
  });

  it('names X for an X post', () => {
    expect(listenMeta({ source: 'x', community: null, postedAt: ago(2) }, now)).toBe(
      'X · 2 days ago',
    );
  });

  it('says 1 day ago and today in plain words', () => {
    expect(listenMeta({ source: 'x', community: null, postedAt: ago(1) }, now)).toBe(
      'X · 1 day ago',
    );
    expect(listenMeta({ source: 'x', community: null, postedAt: ago(0.2) }, now)).toBe('X · today');
  });

  it('shows no age when the date is missing or not a date', () => {
    expect(listenMeta({ source: 'reddit', community: 'saas', postedAt: null }, now)).toBe('r/saas');
    expect(listenMeta({ source: 'reddit', community: null, postedAt: 'nope' }, now)).toBe('Reddit');
  });
});

describe('actionLabels', () => {
  it('each button names what the user gets', () => {
    expect(actionLabels('article', 'zapier.com')).toEqual({
      get: 'Get a pitch email',
      open: 'Open the pitch email',
    });
    expect(actionLabels('own_site', 'heygen.com')).toEqual({
      get: 'Get a page outline',
      open: 'Open the outline',
    });
    expect(actionLabels('listen_thread', 'reddit.com')).toEqual({
      get: 'Get reply points',
      open: 'Open the reply points',
    });
    expect(actionLabels('listen_topic', '')).toEqual({
      get: 'Get a page outline',
      open: 'Open the outline',
    });
    expect(actionLabels('platform', 'youtube.com')).toEqual({
      get: 'Get 3 video ideas',
      open: 'Open the ideas',
    });
    expect(actionLabels('platform', 'reddit.com')).toEqual({
      get: 'Get 3 post ideas',
      open: 'Open the ideas',
    });
  });
});
