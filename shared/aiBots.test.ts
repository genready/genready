import { describe, it, expect } from 'vitest';
import { AI_BOT_CATALOG, botById, matchBot, outcomeOf, statusText } from './aiBots';

describe('ai bot catalog', () => {
  it('matches a bot by its token, without case', () => {
    expect(
      matchBot('Mozilla/5.0 (compatible; Claude-SearchBot/1.0; +searchbot@anthropic.com)')?.id,
    ).toBe('Claude-SearchBot');
    expect(matchBot('Claude-User (claude-code/2.1.327; +https://support.anthropic.com/)')?.id).toBe(
      'Claude-User',
    );
    expect(matchBot('mozilla/5.0 (compatible; BINGBOT/2.0)')?.id).toBe('bingbot');
    expect(matchBot('Mozilla/5.0 (Windows NT 10.0) Chrome/140')).toBeNull();
  });

  it('no token is a part of another token', () => {
    const ids = AI_BOT_CATALOG.map((b) => b.id.toLowerCase());
    const offenders: string[] = [];
    for (const a of ids)
      for (const b of ids) if (a !== b && b.includes(a)) offenders.push(`${a} in ${b}`);
    expect(offenders).toEqual([]);
  });

  it('keeps the order, the groups and the ip lists of the brief', () => {
    expect(AI_BOT_CATALOG.map((b) => b.id)).toEqual([
      'ChatGPT-User',
      'Claude-User',
      'Perplexity-User',
      'DuckAssistBot',
      'MistralAI-User',
      'OAI-SearchBot',
      'Claude-SearchBot',
      'PerplexityBot',
      'Applebot',
      'GPTBot',
      'ClaudeBot',
      'CCBot',
      'meta-externalagent',
      'Amazonbot',
      'Bytespider',
      'Googlebot',
      'bingbot',
    ]);
    expect(botById('CCBot')).toEqual({
      id: 'CCBot',
      label: 'Common Crawl',
      group: 'training',
      ipList: 'ccbot',
    });
    expect(botById('DuckAssistBot')?.ipList).toBe('duckassistbot');
    expect(botById('MistralAI-User')?.ipList).toBe('mistralai-user');
    expect(botById('Applebot')?.ipList).toBe('applebot');
    expect(botById('Amazonbot')?.ipList).toBe('amazonbot');
    expect(AI_BOT_CATALOG.filter((b) => b.ipList === null).map((b) => b.id)).toEqual([
      'meta-externalagent',
      'Bytespider',
    ]);
    expect(botById('Claude-SearchBot')?.group).toBe('search');
    expect(botById('Googlebot')?.group).toBe('engines');
    expect(botById('nope')).toBeUndefined();
  });
});

describe('outcomeOf', () => {
  it.each([
    [200, 'html', '/', 'read'],
    [200, 'css', '/a.css', null],
    [200, 'json', '/api/send', null],
    [304, '', '/guide', 'read'],
    [304, '', '/logo.png', null],
    [301, 'html', '/old', null],
    [403, 'html', '/', 'refused'],
    [403, 'txt', '/guide', 'refused'],
    [429, '', '/guide', 'refused'],
    [401, 'html', '/x', 'refused'],
    [451, 'html', '/x', 'refused'],
    [403, 'html', '/logo.png', null],
    [403, 'html', '/robots.txt', 'refused'],
    [200, 'txt', '/robots.txt', null],
    [404, 'html', '/robots.txt', null],
    [304, '', '/robots.txt', null],
    [500, 'html', '/robots.txt', null],
    [200, 'html', '/robots.txt', null],
    [403, 'empty', '/guide', 'refused'],
    [404, 'html', '/gone', 'not_found'],
    [410, 'html', '/gone', 'not_found'],
    [500, 'html', '/x', 'server_error'],
    [522, '', '/x', 'server_error'],
    [200, 'html', '/cdn-cgi/rum', null],
    [204, 'html', '/x', null],
  ])('%i %s %s is %s', (status, contentType, path, want) => {
    expect(outcomeOf({ status, contentType, path })).toBe(want);
  });

  it('ignores the query string and the case of the path', () => {
    expect(outcomeOf({ status: 403, contentType: 'html', path: '/Logo.PNG?v=2' })).toBeNull();
    expect(outcomeOf({ status: 403, contentType: 'html', path: '/Robots.txt?x=1' })).toBe(
      'refused',
    );
    expect(outcomeOf({ status: 404, contentType: 'txt', path: '/robots.txt?x=1' })).toBeNull();
  });

  it('counts the media extensions as no page', () => {
    for (const ext of ['jpg', 'svg', 'css', 'js', 'woff2', 'mp4', 'mp3', 'map', 'zip']) {
      expect(outcomeOf({ status: 500, contentType: 'html', path: `/f.${ext}` })).toBeNull();
    }
  });
});

describe('statusText', () => {
  it('status text has words first and the code in brackets', () => {
    expect(statusText(403)).toBe('refused (error 403: access forbidden)');
    expect(statusText(401)).toBe('refused (error 401: login required)');
    expect(statusText(429)).toBe('told to slow down (error 429: too many requests)');
    expect(statusText(451)).toBe('refused (error 451: unavailable for legal reasons)');
    expect(statusText(404)).toBe('The page does not exist (error 404: not found)');
    expect(statusText(410)).toBe('The page was removed (error 410: gone)');
    expect(statusText(503)).toBe('The site failed to answer (error 503: server error)');
  });

  it('keeps words first for a code it does not know', () => {
    expect(statusText(418)).toBe('The site answered with an error (error 418)');
  });
});
