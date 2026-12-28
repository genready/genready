import { describe, it, expect } from 'vitest';
// The Action is plain ESM with no dependencies so it can be published on its
// own. Tested from here because this is where vitest looks.
import {
  selectBlocking,
  summarize,
  COMMENT_MARKER,
  limitsOf,
} from '../../integrations/github-action/gate.js';

type Finding = Record<string, unknown>;

function finding(over: Finding = {}): Finding {
  return {
    id: 'crawl.robots.ai_blocked~a1b2',
    ruleId: 'crawl.robots.ai_blocked',
    metric: 'AI Access Rules',
    severity: 'high',
    determinism: 'deterministic',
    agentPolicy: 'apply',
    scope: { level: 'page', urls: ['https://example.com/'], affectedPageCount: 1 },
    ...over,
  };
}

describe('selectBlocking', () => {
  it('blocks a change that re-adds a crawler block after it was fixed', () => {
    // The case the whole check exists for: somebody proved GPTBot could read
    // the site, and this pull request undoes it.
    const regressed = finding({ state: { status: 'regressed' } });

    expect(selectBlocking([regressed], 'regressed')).toEqual([regressed]);
  });

  it('stays quiet on a problem that was never fixed in the first place', () => {
    // Failing here would block every pull request on a site that has always
    // had the problem, which teaches people to switch the check off.
    expect(selectBlocking([finding({ state: { status: 'open' } })], 'regressed')).toEqual([]);
    expect(selectBlocking([finding()], 'regressed')).toEqual([]);
  });

  it('never blocks on a judgement call, however severe', () => {
    const judgment = finding({
      ruleId: 'content.ai_text.detected',
      determinism: 'judgment',
      severity: 'critical',
      state: { status: 'regressed' },
    });

    expect(selectBlocking([judgment], 'regressed')).toEqual([]);
    expect(selectBlocking([judgment], 'high')).toEqual([]);
  });

  it('never blocks on a heuristic either', () => {
    const heuristic = finding({ determinism: 'heuristic', state: { status: 'regressed' } });
    expect(selectBlocking([heuristic], 'high')).toEqual([]);
  });

  it('ignores low and medium severity, which are not worth stopping a merge', () => {
    for (const severity of ['medium', 'low', 'info']) {
      const f = finding({ severity, state: { status: 'regressed' } });
      expect(selectBlocking([f], 'regressed')).toEqual([]);
    }
  });

  it('blocks critical as readily as high', () => {
    const critical = finding({ severity: 'critical', state: { status: 'regressed' } });
    expect(selectBlocking([critical], 'regressed')).toHaveLength(1);
  });

  it('is case-insensitive about severity, since it comes over the wire', () => {
    const shouty = finding({ severity: 'HIGH', state: { status: 'regressed' } });
    expect(selectBlocking([shouty], 'regressed')).toHaveLength(1);
  });

  it('blocks any provable high finding in the stricter mode', () => {
    const open = finding({ state: { status: 'open' } });
    expect(selectBlocking([open], 'high')).toEqual([open]);
  });

  it('reports without blocking when told never to fail', () => {
    const regressed = finding({ state: { status: 'regressed' } });
    expect(selectBlocking([regressed], 'never')).toEqual([]);
  });

  it('survives an empty or missing list', () => {
    expect(selectBlocking([], 'regressed')).toEqual([]);
    expect(selectBlocking(undefined as never, 'regressed')).toEqual([]);
  });
});

describe('summarize', () => {
  it('leads with the verdict and names what broke', () => {
    const blocking = [finding({ state: { status: 'regressed' } })];
    const body = summarize({ findings: blocking, blocking, url: 'https://example.com/' });

    expect(body).toContain('❌');
    expect(body).toContain('1 blocking problem');
    expect(body).toContain('crawl.robots.ai_blocked');
    expect(body).toContain('confirmed fixed before');
  });

  it('says plainly that nothing blocks', () => {
    const body = summarize({ findings: [finding()], blocking: [], url: 'https://example.com/' });

    expect(body).toContain('✅');
    expect(body).toContain('nothing blocking');
    // The page can be the live site, which does not have the change yet.
    expect(body).not.toContain('Merging');
  });

  it('names the findings that do not block', () => {
    const body = summarize({ findings: [finding()], blocking: [] });
    expect(body).toContain('1 not blocking');
    expect(body).toContain('crawl.robots.ai_blocked');
  });

  it.each([[undefined], [null]])('does not call a missing list (%s) a clean page', (findings) => {
    const body = summarize({ findings: findings as never, blocking: [] });

    expect(body).toContain('not checked');
    expect(body).not.toContain('✅');
  });

  it('gives the reason when the check did not run', () => {
    const body = summarize({ notChecked: 'The site is down.', url: 'https://example.com/' });

    expect(body).toContain('not checked');
    expect(body).toContain('The site is down.');
    expect(body).not.toContain('✅');
  });

  it('says that the newest site analysis did not run, when the result is older', () => {
    const body = summarize({ findings: [], blocking: [], notes: ['robots.txt blocks us'] });
    expect(body).toContain('robots.txt blocks us');
  });

  it.each([[[]], [[finding()]]])('is not green when a part was not checked', (findings) => {
    const body = summarize({ findings, blocking: [], gaps: ['robots.txt did not answer.'] });

    expect(body).toContain('Not checked: robots.txt did not answer.');
    expect(body).not.toMatch(/✅|nothing blocking|no findings/);
  });

  it('gives the missing part next to a blocking problem', () => {
    const blocking = [finding()];
    const body = summarize({ findings: blocking, blocking, gaps: ['robots.txt did not answer.'] });
    expect(body).toContain('❌');
    expect(body).toContain('Not checked: robots.txt did not answer.');
  });

  it('writes text of the API as text: no link, no image, no person or issue', () => {
    const nasty = '@octo-org/team #12 <img src=x> [a](http://b) **bold** `code`';
    const bodies = [
      summarize({ notChecked: nasty }),
      summarize({ findings: [finding({ metric: nasty, ruleId: nasty })], blocking: [] }),
      summarize({ findings: [], notes: [nasty], gaps: [nasty], url: `https://x.com/${nasty}` }),
    ];
    for (const body of bodies) {
      // Outside of code, where GitHub reads neither mentions nor markdown.
      const text = body.replace(/`[^`]*`/g, '').replaceAll('&#8203;', '\u200b');
      expect(text).not.toMatch(/@\w|#\d|(?<!\\)<img|(?<!\\)\[a|(?<!\\)\*\*?bold/);
    }
  });

  it('folds the non-blocking findings away instead of burying the verdict', () => {
    const blocking = [finding({ state: { status: 'regressed' } })];
    const advisory = finding({ ruleId: 'content.cohesion.low', metric: 'Topic Focus' });
    const body = summarize({ findings: [...blocking, advisory], blocking });

    expect(body).toContain('<details>');
    expect(body).toContain('1 more, not blocking');
  });

  it('cannot be broken out of a table cell by page content', () => {
    // metric and urls originate from the scanned page, so a hostile site must
    // not be able to forge extra rows or escape the table.
    const nasty = finding({
      metric: 'Evil | row\n| injected | cells | here |',
      state: { status: 'regressed' },
    });
    const body = summarize({ findings: [nasty], blocking: [nasty] });

    const tableRows = body.split('\n').filter((l) => l.startsWith('|'));
    // Header, separator, and exactly one finding row.
    expect(tableRows).toHaveLength(3);
    expect(body).toContain('\\|');
  });

  it('carries the marker that lets the next run replace this comment', () => {
    expect(COMMENT_MARKER).toContain('genready');
  });
});

describe('limitsOf', () => {
  const now = Date.parse('2026-12-28T12:00:00Z');
  const page = (over: object = {}) =>
    limitsOf({ findings: [], ...over }, { isSite: false, failOn: 'regressed', now });
  const site = (over: object = {}) =>
    limitsOf(
      { findings: [], analyzedAt: '2026-12-27T12:00:00Z', failedPages: 0, ...over },
      { isSite: true, failOn: 'regressed', now },
    );

  it('has nothing to say about a complete page report', () => {
    expect(page({ findings: [finding({ state: { status: 'open' } })] })).toEqual({
      gaps: [],
      notes: [],
    });
  });

  it('names robots.txt when its rules could not be read', () => {
    const scores = { details: { robots_txt: { accessUnverified: true } } };
    expect(page({ scores }).gaps).toEqual([expect.stringContaining('robots.txt')]);
    expect(site({ accessUnverified: true }).gaps).toEqual([expect.stringContaining('robots.txt')]);
  });

  it.each([
    ['no state', undefined],
    ['the state from before the scan', { status: 'verified' }],
  ])('does not guess what came back: %s', (_name, state) => {
    const known = finding({ severity: 'low', state: { status: 'open' } });
    const findings = [known, finding({ state })];

    expect(page({ findings }).gaps).toEqual([expect.stringContaining('fixed before')]);
    expect(limitsOf({ findings }, { isSite: false, failOn: 'high', now }).gaps).toEqual([]);
  });

  it('accepts a later check of a site finding, but no answer without any state', () => {
    expect(site({ findings: [finding({ state: { status: 'verified' } })] }).gaps).toEqual([]);
    expect(site({ findings: [finding()] }).gaps).toEqual([expect.stringContaining('fixed before')]);
  });

  it('always gives the date of a site analysis, and the pages without a result', () => {
    expect(site({ failedPages: 40, completedPages: 60 })).toEqual({
      gaps: [],
      notes: [
        'Site analysis of 2026-12-27.',
        '40 pages could not be read. They are not in this result.',
      ],
    });
  });

  it.each([
    ['older than 8 days', { analyzedAt: '2026-12-20T11:59:59Z' }, '2026-12-20'],
    ['no date', { analyzedAt: null }, 'how old'],
    ['a copy before 0.1.3', { analyzedAt: undefined }, '0.1.3'],
    ['no page', { failedPages: 40, completedPages: 0 }, 'No page'],
  ])('is not a result for the site: %s', (_name, over, text) => {
    expect(site(over).gaps).toEqual([expect.stringContaining(text)]);
  });

  // A weekly analysis is a little older than 7 days until the next one ends.
  it('accepts a weekly analysis', () => {
    expect(site({ analyzedAt: '2026-12-20T12:00:01Z' }).gaps).toEqual([]);
  });

  it('says when the newest site analysis could not scan the site', () => {
    const blockedRun = { error: 'robots.txt blocks our crawler.' };
    expect(site({ blockedRun }).notes.join(' ')).toContain('robots.txt blocks our crawler.');
  });
});
