import { describe, it, expect } from 'vitest';
import { AI_BOT_CATALOG, botById, matchBot, outcomeOf, statusText } from './aiBots';
// The WordPress plugin reads this file too, so both languages test the same cases.
import cases from './aiBotCases.json';

describe('ai bot catalog', () => {
  it.each(cases.bots as [string, string | null][])('%s is %s', (userAgent, id) => {
    expect(matchBot(userAgent)?.id ?? null).toBe(id);
  });

  it('matches the real user agent of every bot to that bot', () => {
    expect(Object.keys(cases.userAgents).sort()).toEqual(AI_BOT_CATALOG.map((b) => b.id).sort());
    for (const [id, userAgent] of Object.entries(cases.userAgents)) {
      expect(matchBot(userAgent)?.id, id).toBe(id);
    }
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
  it.each(cases.outcomes as [number, string, string, string | null][])(
    '%i %s %s is %s',
    (status, contentType, path, want) => {
      expect(outcomeOf({ status, contentType, path })).toBe(want);
    },
  );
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
