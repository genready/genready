import { describe, expect, it } from 'vitest';
import { sourceOf } from './trafficSource';

const ofSite = (host: string) => {
  const { kind, name } = sourceOf({ host, campaign: null });
  return `${kind}: ${name}`;
};

describe('sourceOf', () => {
  it.each([
    ['google.com', 'search: Google search'],
    ['google.co.uk', 'search: Google search'],
    ['google.de', 'search: Google search'],
    ['bing.com', 'search: Bing search'],
    ['m.baidu.com', 'search: Baidu search'],
    ['chatgpt.com', 'ai: ChatGPT'],
    ['claude.ai', 'ai: Claude'],
    ['gemini.google.com', 'ai: Gemini'],
    ['t.co', 'social: X'],
    ['l.facebook.com', 'social: Facebook'],
    ['news.ycombinator.com', 'social: Hacker News'],
    ['News.Example', 'site: news.example'],
  ])('%s is %s', (host, expected) => {
    expect(ofSite(host)).toBe(expected);
  });

  it('does not take a part of a name for the site', () => {
    expect(ofSite('notbing.com')).toBe('site: notbing.com');
    expect(ofSite('google.com.evil.example')).toBe('site: google.com.evil.example');
    // Another service of Google is no search.
    expect(ofSite('docs.google.com')).toBe('site: docs.google.com');
  });

  it('takes the campaign before the site', () => {
    expect(sourceOf({ host: 'google.com', campaign: 'mail' })).toEqual({
      kind: 'campaign',
      name: 'mail',
    });
  });

  // ChatGPT adds utm_source=chatgpt.com to its links.
  it('knows an AI assistant by its tag', () => {
    expect(sourceOf({ host: null, campaign: 'chatgpt.com' })).toEqual({
      kind: 'ai',
      name: 'ChatGPT',
    });
  });

  it('is direct without both', () => {
    expect(sourceOf({ host: null, campaign: null }).kind).toBe('direct');
  });
});
