import { describe, expect, it } from 'vitest';
import type { WeekView } from '@shared/aiVisibilityTypes';
import {
  COPY,
  formatPct,
  headline,
  isOwnHost,
  mondayOf,
  nextCheckLine,
  progressLine,
  safeHttpUrl,
  sampleLine,
  saveErrorOf,
  setupErrorText,
  setupSourceText,
  urlLabel,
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

describe('the headings of a plan', () => {
  it('are the ones of the shared plan text, also on the cards', async () => {
    const { PLAN_HEADINGS } = await import('@shared/planText');
    const { COPY: copy, CARD_COPY: card } = await import('./ai-visibility');
    for (const [key, value] of Object.entries(PLAN_HEADINGS)) {
      expect(copy[key as keyof typeof copy]).toEqual(value);
    }
    expect(card.kindLabel).toEqual(PLAN_HEADINGS.kindLabel);
  });
});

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

describe('setupSourceText', () => {
  const TRACK =
    'Then it asks AI these questions 3 times a week and checks if the answers name your brand or link to any page of your site.';

  it('says that the user chooses the pages of a site scan', () => {
    const pages = ['https://example.com/'];
    expect(setupSourceText({ kind: 'site_analysis', day: '2026-12-12', pages })).toBe(
      `GenReady suggests questions from the pages you choose. ${TRACK}`,
    );
  });

  it('names the page report when there is no site analysis', () => {
    expect(
      setupSourceText({ kind: 'page_report', day: '2026-12-10', pages: ['https://example.com/'] }),
    ).toBe(`GenReady suggests questions from the page in your report of 10 Dec. ${TRACK}`);
  });

  it('asks for a scan when there is none', () => {
    expect(setupSourceText({ kind: 'none', day: null, pages: [] })).toBe(
      'Scan this site first. GenReady suggests prompts from the text of its pages. You can also add prompts by hand.',
    );
  });

  it('says it in general words while the source is not known', () => {
    expect(setupSourceText(undefined)).toBe(
      `GenReady suggests questions from the main pages of your last scan. ${TRACK}`,
    );
  });
});

describe('progressLine', () => {
  const line = (eta: Parameters<typeof progressLine>[0]['eta'], done = 69) =>
    progressLine({ done, total: 96, eta });

  it('gives the measured time', () => {
    expect(line({ kind: 'minutes', minutes: 8 })).toBe(
      '69 of 96 answers are in. About 8 minutes left. You can close this page.',
    );
    expect(line({ kind: 'minutes', minutes: 1 })).toBe(
      '69 of 96 answers are in. About 1 minute left. You can close this page.',
    );
  });

  it('gives a range before the speed is known', () => {
    expect(line({ kind: 'range', low: 10, high: 35 }, 0)).toBe(
      '0 of 96 answers are in. About 10 to 35 minutes left. You can close this page.',
    );
  });

  it('gives no time when the answers do not move', () => {
    expect(line({ kind: 'none' }, 9)).toBe(
      '9 of 96 answers are in. The other answers are delayed. You can close this page.',
    );
  });

  it('says "is in" for 1 answer', () => {
    expect(line({ kind: 'none' }, 1)).toMatch(/^1 of 96 answers is in\./);
  });
});

describe('gap list copy', () => {
  it('the names-you lines use a singular verb for 1 answer', () => {
    expect(COPY.threadNamesYou(1)).toBe('1 answer now cites the thread and names you');
    expect(COPY.threadNamesYou(3)).toBe('3 answers now cite the thread and name you');
    expect(COPY.placeNamesYou(1)).toBe('1 answer now cites the place and names you');
    expect(COPY.placeNamesYou(2)).toBe('2 answers now cite the place and name you');
  });

  it('the Done hint of a reply sends the user to the browser address, never to a share link', () => {
    expect(COPY.replyLinkHint).toBe(
      'Paste the link of your reply. On Reddit, open your reply in a browser and copy the address. A share link with /s/ does not work.',
    );
  });

  it('citedIn counts the answers and the prompts', () => {
    expect(COPY.citedIn(1, 1)).toBe(
      'AI cited it in 1 answer, for 1 of your prompts, in the last 4 weeks',
    );
    expect(COPY.citedIn(7, 3)).toBe(
      'AI cited it in 7 answers, for 3 of your prompts, in the last 4 weeks',
    );
    expect(COPY.citedIn(1200, 18)).toBe(
      'AI cited it in 1,200 answers, for 18 of your prompts, in the last 4 weeks',
    );
  });

  it('briefsLeft counts plans and names the current month', () => {
    expect(COPY.briefsLeft(2, 'December')).toBe('2 of 4 plans left in December');
    expect(COPY.briefsLeft(0, 'January')).toBe('0 of 4 plans left in January');
  });

  it('the section speaks of plans, never of briefs', () => {
    expect(COPY.gapsTitle).toBe('Where to add your site');
    const gapCopy = [
      COPY.gapsIntro,
      COPY.gapsEmpty,
      COPY.noBriefsLeft,
      COPY.writingBriefHint,
      COPY.briefFailed,
      COPY.yourBriefsTitle,
      COPY.briefLoadError,
      ...Object.values(COPY.briefStatus),
    ].join(' ');
    expect(gapCopy).not.toMatch(/brief/i);
    expect(COPY.yourBriefsTitle).toBe('Your plans');
  });

  it('morePrompts counts the hidden prompts', () => {
    expect(COPY.morePrompts(1)).toBe('+1 more prompt');
    expect(COPY.morePrompts(15)).toBe('+15 more prompts');
  });

  it('the new copy has no em dash', () => {
    const text = JSON.stringify(COPY);
    expect(text).not.toContain('\u2014');
  });
});

describe('urlLabel', () => {
  it('shows the host and the path, without the protocol, www, query or trailing slash', () => {
    expect(urlLabel('https://www.youtube.com/watch?v=1')).toBe('youtube.com/watch');
    expect(urlLabel('https://zapier.com/')).toBe('zapier.com');
    expect(urlLabel('https://zapier.com/blog/best/')).toBe('zapier.com/blog/best');
  });

  it('returns a text that is not a URL as it is', () => {
    expect(urlLabel('not a url')).toBe('not a url');
  });
});
