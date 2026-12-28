import { describe, it, expect } from 'vitest';
// The Action is plain ESM with no dependencies so it can be published on its
// own. Tested from here because this is where vitest looks.
import {
  selectBlocking,
  summarize,
  COMMENT_MARKER,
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

  it('says plainly that merging is fine when nothing blocks', () => {
    const body = summarize({ findings: [finding()], blocking: [], url: 'https://example.com/' });

    expect(body).toContain('✅');
    expect(body).toContain('Merging is fine');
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
    const body = summarize({ findings: [], blocking: [], note: 'robots.txt blocks us' });
    expect(body).toContain('robots.txt blocks us');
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
