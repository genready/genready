import { describe, expect, it } from 'vitest';
import type { WeekView } from '@shared/aiVisibilityTypes';
import {
  formatPct,
  headline,
  isOwnHost,
  mondayOf,
  nextCheckLine,
  safeHttpUrl,
  sampleLine,
  saveErrorOf,
  setupErrorText,
} from './ai-visibility';

const week = (over: Partial<WeekView> = {}): WeekView => ({
  weekStart: '2026-12-14',
  answers: 300,
  mentionedPct: 34.4,
  citedPct: 20,
  lowPct: 28.4,
  highPct: 39.6,
  runDays: 3,
  engines: [],
  branded: null,
  ...over,
});
const NOW = new Date('2026-12-20T23:00:00Z'); // the Sunday of that week

describe('the numbers', () => {
  it('rounds a percentage and shows "-" for null', () => {
    expect([formatPct(34.5), formatPct(0), formatPct(null)]).toEqual(['35%', '0%', '-']);
  });

  it('headline shows the range only when there is one', () => {
    expect(headline(week())).toBe('Named in 34% of AI answers (28-40%)');
    expect(headline(week({ lowPct: null, highPct: null }))).toBe('Named in 34% of AI answers');
  });

  it('sampleLine names the week when it is not this week', () => {
    expect(sampleLine(week(), NOW)).toBe('from 300 answers this week');
    expect(sampleLine(week({ answers: 1 }), NOW)).toBe('from 1 answer this week');
    expect(sampleLine(week(), new Date('2026-12-21T00:00:00Z'))).toBe(
      'from 300 answers in the week of 14 Dec 2026',
    );
  });

  it('a week starts on Monday (UTC)', () => {
    expect(mondayOf(new Date('2026-12-14T00:00:00Z'))).toBe('2026-12-14');
    expect(mondayOf(NOW)).toBe('2026-12-14');
  });

  it('nextCheckLine names the weekday', () => {
    expect(nextCheckLine('2026-12-16')).toBe('Next check: Wednesday');
  });
});

describe('links and hosts', () => {
  it('safeHttpUrl refuses every other scheme', () => {
    expect(safeHttpUrl('https://example.com/a')).toBe('https://example.com/a');
    for (const bad of ['javascript:alert(1)', 'data:text/html,x', '/relative', '']) {
      expect(safeHttpUrl(bad), bad).toBeNull();
    }
  });

  it('isOwnHost knows subdomains, not look-alikes', () => {
    expect(isOwnHost('blog.example.com', 'www.example.com')).toBe(true);
    expect(isOwnHost('notexample.com', 'example.com')).toBe(false);
  });
});

describe('the errors', () => {
  it('keeps the text of the server only where it says more', () => {
    expect(setupErrorText('RATE_LIMITED', '5 times an hour')).toBe('5 times an hour');
    expect(setupErrorText(undefined, '<html>')).not.toContain('<html>');
    expect(saveErrorOf('SERVICE_UNAVAILABLE', 'Could not check the country.')).toEqual({
      field: 'form',
      text: 'Could not check the country.',
    });
    expect(saveErrorOf(undefined, '<html>').text).not.toContain('<html>');
  });
});
