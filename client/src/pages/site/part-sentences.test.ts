import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { botView } from '@/components/ai-bots/test-fixtures';
import { botsSentence, pagesSentence, searchSentence } from './part-sentences';
import { pageRow } from './test-utils';

describe('the sentence of Pages counts the pages with a result', () => {
  it.each([
    [
      'some pages failed',
      [pageRow('/', 80), pageRow('/a', null)],
      '1 page scanned. Lowest score: 80',
    ],
    [
      'all pages have a result',
      [pageRow('/', 80), pageRow('/a', 0)],
      '2 pages scanned. Lowest score: 0',
    ],
    ['every page failed', [pageRow('/', null), pageRow('/a', null)], 'No page could be scanned.'],
    ['the scan has no pages', [], 'No page could be scanned.'],
  ])('when %s', (_, pages, expected) => {
    expect(pagesSentence(pages as never)).toBe(expected);
  });

  it('a failed report with a score of 0 is not a result', () => {
    const failed = {
      ...pageRow('/a', 0),
      report: { id: 'r', status: 'failed', finalScores: { overall: 0 } },
    };
    expect(pagesSentence([pageRow('/', 80), failed] as never)).toBe(
      '1 page scanned. Lowest score: 80',
    );
  });
});

describe('the sentence of Google Search', () => {
  const summary = { status: 'ok', ai: { clicks: 1, impressions: 1234 }, pages: [] };

  it('says when the numbers are the ones of the whole property', () => {
    expect(searchSentence({ ...summary, aiScopeWholeProperty: true } as never)).toBe(
      '1,234 impressions and 1 click in Google AI answers in the last 28 days, for the whole Google property.',
    );
    expect(searchSentence(summary as never)).toBe(
      '1,234 impressions and 1 click in Google AI answers in the last 28 days.',
    );
  });
});

describe('the sentence of AI bot visits', () => {
  const old = { outdated: true, range: { start: '2026-09-17', end: '2026-10-14' } };
  const [warning] = botView().warnings;

  beforeEach(() => vi.useFakeTimers({ now: new Date('2026-12-28T12:00:00Z') }));
  afterEach(() => vi.useRealTimers());

  it.each([
    [{}, [warning], '1 bot is refused.'],
    [{}, [warning, warning], '2 bots are refused.'],
    [old, [warning], '1 bot was refused in the 7 days up to Oct 14.'],
    [old, [warning, warning], '2 bots were refused in the 7 days up to Oct 14.'],
  ])('%o', (over, warnings, expected) => {
    expect(botsSentence(botView({ ...over, warnings }))).toBe(expected);
  });
});
