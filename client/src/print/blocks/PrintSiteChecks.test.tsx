import { describe, it, expect } from 'vitest';
import type { SiteChecks, MarkdownCoverage } from '@shared/siteChecks';
import { renderToStaticMarkup } from 'react-dom/server';
import { AiAccessMap } from '@/components/ai-access-map';
import { buildRows, PrintSiteChecks } from './PrintSiteChecks';

const coverage: MarkdownCoverage = {
  checkedPages: 23,
  servedPages: 11,
  viaAlternatePages: 0,
  unknownPages: 0,
  failingPages: Array.from({ length: 10 }, (_, i) => ({
    url: `https://x.com/p${i}`,
    reason: 'html_returned' as const,
  })),
  failingPagesTotal: 12,
  varyMissingPages: [],
  varyMissingTotal: 0,
  medianSavingsPct: 80,
};

const checks = (cov: MarkdownCoverage): SiteChecks => ({
  version: 2,
  computedAt: '2026-10-04T00:00:00Z',
  llmsTxt: { status: 'error' },
  aiAccess: { status: 'error' },
  schemaConsistency: { status: 'error' },
  agentStandards: {
    status: 'warn',
    detectedCount: 1,
    totalCount: 8,
    standards: [
      {
        key: 'markdownNegotiation',
        label: 'Markdown for agents',
        detected: true,
        fix: '12 of 23 pages do not send a markdown version.',
        coverage: cov,
      },
    ],
  },
});

describe('PrintSiteChecks buildRows', () => {
  it('adds a Markdown for agents row with coverage and failing pages', () => {
    const row = buildRows(checks(coverage)).find((r) => r.label === 'Markdown for agents');
    expect(row?.status).toBe('warn');
    expect(row?.finding).toContain('Served on 11 of 23 pages.');
    expect(row?.finding).toContain('https://x.com/p0');
    expect(row?.finding).toContain('and 2 more');
  });

  it('passes when every checked page is served and none has a Vary gap', () => {
    const clean = { ...coverage, failingPages: [], failingPagesTotal: 0, servedPages: 23 };
    const row = buildRows(checks(clean)).find((r) => r.label === 'Markdown for agents');
    expect(row?.status).toBe('pass');
  });

  it('names the pages a firewall blocks also when the robots.txt check did not complete', () => {
    const run = checks(coverage);
    run.aiAccess = { status: 'error', firewallBlockedPages: 3 };
    const row = buildRows(run).find((r) => r.label === 'AI access');
    expect(row?.finding).toBe(
      'The robots.txt check did not complete for this run. A firewall also blocked AI crawlers on 3 pages.',
    );
    run.aiAccess = { status: 'error' };
    expect(buildRows(run)[0].finding).toBe('This check did not complete for this run.');
  });

  it('says the same as the page when the site has no robots.txt', () => {
    const run = checks(coverage);
    const none = { status: 'pass' as const, robotsFound: false, bots: [], totalBlockedPages: 0 };
    run.aiAccess = none;
    const text =
      'No robots.txt found, so no rule blocks AI crawlers. Nothing was verified as allowed either.';
    expect(buildRows(run)[0].finding).toBe(text);
    expect(renderToStaticMarkup(<AiAccessMap check={none} />)).toContain(text);

    run.aiAccess = { ...none, status: 'fail', firewallBlockedPages: 1 };
    expect(buildRows(run)[0].finding).toBe(
      `${text} A firewall also blocked AI crawlers on 1 page.`,
    );
    run.aiAccess = { ...none, robotsFound: true };
    expect(buildRows(run)[0].finding).toBe('robots.txt permits every AI crawler checked.');
  });

  it('shows a block of only training crawlers as a neutral fact', () => {
    const run = checks(coverage);
    // As stored before: the status was "fail" for this too.
    const training = {
      status: 'fail' as const,
      robotsFound: true,
      bots: [{ bot: 'GPTBot', fullyBlocked: true, blockedSections: [] }],
      totalBlockedPages: 5,
      firewallBlockedPages: 0,
    };
    run.aiAccess = training;
    expect(buildRows(run)[0]).toEqual({
      label: 'AI access',
      status: 'info',
      finding:
        'robots.txt lets every AI search bot in. It keeps AI training crawlers out of 5 pages, which is a choice of the site owner.',
    });
    const html = renderToStaticMarkup(<PrintSiteChecks checks={run} />);
    expect(html).toContain('>Info<');
    const page = renderToStaticMarkup(<AiAccessMap check={training} />);
    expect(page).not.toContain('red');
    expect(page).toContain('GPTBot');
    expect(page).toContain('is a choice about AI training');

    run.aiAccess = { ...training, firewallBlockedPages: 1 };
    expect(buildRows(run)[0].status).toBe('fail');
  });

  it('counts the pages that AI search bots cannot read', () => {
    const run = checks(coverage);
    run.aiAccess = {
      status: 'fail',
      robotsFound: true,
      bots: [
        {
          bot: 'OAI-SearchBot',
          fullyBlocked: false,
          blockedSections: [{ section: '/a', affectedPages: 1 }],
        },
        {
          bot: 'GPTBot',
          fullyBlocked: true,
          blockedSections: [{ section: '/', affectedPages: 9 }],
        },
      ],
      totalBlockedPages: 9,
      searchBlockedPages: 1,
    };
    expect(buildRows(run)[0]).toMatchObject({
      status: 'fail',
      finding: 'robots.txt blocks 1 page from at least one AI search bot.',
    });
  });

  it('adds no row for runs without coverage', () => {
    const old = checks(coverage);
    if ('standards' in old.agentStandards) delete old.agentStandards.standards[0].coverage;
    expect(buildRows(old).some((r) => r.label === 'Markdown for agents')).toBe(false);
  });
});
