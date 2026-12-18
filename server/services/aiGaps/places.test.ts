import { describe, expect, it } from 'vitest';
import { isOwnHost, ownSiteByText, placeKeyOf, platformOf, registrableHost } from './places';

describe('places', () => {
  it('registrableHost keeps 2 labels, 3 for a 2-part suffix', () => {
    expect(registrableHost('WWW.Blog.Zapier.com')).toBe('zapier.com');
    expect(registrableHost('news.bbc.co.uk')).toBe('bbc.co.uk');
  });

  it('platformOf knows the platforms and not author blogs on medium', () => {
    expect(platformOf('m.youtube.com')).toBe('youtube.com');
    expect(platformOf('old.reddit.com')).toBe('reddit.com');
    expect(platformOf('medium.com')).toBe('medium.com');
    expect(platformOf('www.medium.com')).toBe('medium.com');
    expect(platformOf('justtalkingtech.medium.com')).toBeNull();
    expect(platformOf('zapier.com')).toBeNull();
  });

  it('placeKeyOf groups a platform by host and keeps an article URL', () => {
    expect(placeKeyOf('https://www.youtube.com/watch?v=1', 'www.youtube.com')).toBe(
      'host:youtube.com',
    );
    expect(placeKeyOf('https://zapier.com/blog/x/', 'zapier.com')).toBe(
      'https://zapier.com/blog/x/',
    );
  });

  it('isOwnHost is true for the site and its subdomains only', () => {
    expect(isOwnHost('blog.hdrobots.com', 'hdrobots.com')).toBe(true);
    expect(isOwnHost('hdrobots.com', 'hdrobots.com')).toBe(true);
    expect(isOwnHost('nothdrobots.com', 'hdrobots.com')).toBe(false);
  });

  it('ownSiteByText matches the label in the answer text, ignoring case, spaces, dots and hyphens', () => {
    expect(ownSiteByText('magichour.ai', ['Try Magic Hour for this.'], [])).toBe(true);
    expect(ownSiteByText('higgs-field.ai', ['Higgsfield is good'], [])).toBe(true);
    expect(ownSiteByText('zapier.com', ['Use a meeting assistant.'], [])).toBe(false);
  });

  it('a label shorter than 4 letters matches only by entities', () => {
    expect(ownSiteByText('x.ai', ['X is a site'], [])).toBe(false);
    expect(ownSiteByText('go.dev', ['Go is fast'], [])).toBe(false);
    expect(ownSiteByText('x.ai', ['...'], ['xAI'])).toBe(true);
  });

  it('an entity matches the label or the whole registrable host without dots', () => {
    expect(ownSiteByText('magichour.ai', ['...'], ['Magic Hour'])).toBe(true);
    expect(ownSiteByText('x.ai', ['...'], ['x.ai'])).toBe(true);
    expect(ownSiteByText('bbc.co.uk', ['...'], ['bbc.co.uk'])).toBe(true);
    expect(ownSiteByText('x.ai', ['...'], ['Other'])).toBe(false);
    expect(ownSiteByText('x.ai', ['...'], ['', '...'])).toBe(false);
  });
});
