/**
 * The client report as a print document, rendered with renderToString in node
 * (the same condition as SiteReportDocument.test.tsx). The data fetch lives in
 * the default export and is not tested here: ClientReportView is pure.
 */
import { describe, expect, it } from 'vitest';
import { renderToString } from 'react-dom/server';
import type { ClientReportData, ClientReportSite, PeriodShare } from '@shared/ee/clientReport';
import { AI_ENGINES } from '@shared/aiTracking';
import { CLIENT_REPORT_DAYS } from '@shared/ee/agency';
import type { GapPlace, ProveView } from '@shared/aiGapTypes';
import type { SiteAuditSummary } from '@shared/ee/auditSummary';
import { parsePrintBranding } from '@/print/branding-context';
import { ClientReportView } from './ClientReportDocument';
import { COVER_FIXES_LABEL, changeText, proveText, scoreTrendText, shortDay } from './report-text';

const WL = parsePrintBranding('?wl=1&brand=Acme%20Digital&color=%231d4ed8&client=Northwind');
const STD = parsePrintBranding('?client=Northwind');

const share = (pct: number | null, low: number | null = null, high: number | null = null) =>
  ({
    mentionedPct: pct,
    lowPct: low,
    highPct: high,
    engines: AI_ENGINES.map((engine, i) => ({
      engine,
      mentionedPct: pct === null ? null : pct + i,
    })),
  }) satisfies PeriodShare;

const place = (over: Partial<GapPlace> = {}): GapPlace => ({
  placeKey: 'k1',
  kind: 'article',
  rank: 1,
  title: 'Best CRM tools',
  host: 'zapier.com',
  url: 'https://zapier.com/best-crm',
  answers: 7,
  prompts: [],
  examples: [],
  brief: null,
  note: null,
  listen: null,
  ...over,
});

const prove = (over: Partial<ProveView['signal1']> = {}): ProveView => ({
  doneOn: '2026-12-01',
  endsOn: '2026-12-29',
  signal1: { state: 'named', checkedOn: '2026-12-15', impressions: null, score: null, ...over },
  signal2: {
    before: { answers: 10, mentionedPct: 10, citedPct: null },
    after: { answers: 12, mentionedPct: 25, citedPct: null },
    placeNamesYou: null,
  },
});

const audit = (over: Partial<SiteAuditSummary> = {}): SiteAuditSummary => ({
  score: 72,
  scoreThen: 66,
  scoreThenAt: '2026-11-20',
  open: 6,
  bySeverity: { critical: 1, high: 2, medium: 3, low: 0 },
  byCategory: { content: 3, crawlability: 1, discovery: 1, agent_readiness: 1 },
  topOpen: [
    {
      ruleId: 'robots',
      label: 'Allow AI crawlers',
      severity: 'critical',
      category: 'crawlability',
      pages: 1,
    },
    {
      ruleId: 'content.filler.high',
      label: 'Filler Words',
      severity: 'high',
      category: 'content',
      pages: 4,
    },
  ],
  fixedInPeriod: [
    { ruleId: 'llms-txt', label: 'Add an llms.txt file', pages: 3, date: '2026-12-10' },
  ],
  fixedInPeriodMore: { count: 0, pages: 0 },
  fixedInPeriodTotal: 3,
  fixedSinceStart: 9,
  regressions: [
    {
      ruleId: 'robots',
      label: 'Allow AI crawlers',
      pages: null,
      regressedAt: '2026-12-18T09:30:00.000Z',
    },
  ],
  regressionsOpen: 1,
  ...over,
});

const site = (n: number, over: Partial<ClientReportSite> = {}): ClientReportSite => ({
  domainId: `d${n}`,
  hostname: `site${n}.example.com`,
  displayName: null,
  visibility: { current: share(40, 28, 52), previous: share(30, 20, 41) },
  gaps: {
    weekStart: '2026-12-21',
    top: [
      place(),
      place({ placeKey: 'k2', rank: 2, title: null, host: 'reddit.com', kind: 'platform' }),
    ],
    plans: [
      { title: 'Get listed in the CRM roundup', kind: 'article', status: 'done', prove: prove() },
      { title: 'Reply in the CRM thread', kind: 'listen_thread', status: 'open', prove: null },
    ],
  },
  audit: audit(),
  ...over,
});

const report = (sites: ClientReportSite[]): ClientReportData => ({
  clientName: 'Northwind',
  periodStart: '2026-12-01',
  periodEnd: '2026-12-22',
  totals: {
    sites: sites.length,
    visibility: { current: 40, previous: 30 },
    score: { current: 72, change: 6, comparedSites: 2, scoredSites: 2 },
    openIssues: 6 * sites.length,
    fixes: 3 * sites.length,
  },
  sites,
});

const html = (data: ClientReportData, branding = WL) =>
  renderToString(<ClientReportView data={data} branding={branding} />);
const sectionCount = (out: string) => (out.match(/data-site-section/g) ?? []).length;

describe('ClientReportView: no site', () => {
  it('shows the cover and the empty line, and no site section', () => {
    const out = html(report([]));
    expect(out).toContain('Northwind');
    expect(out).toContain('Acme Digital');
    expect(out).toContain('December 1, 2026');
    expect(out).toContain('December 22, 2026');
    expect(out).toContain(
      'No live sites in this client yet. Paused sites are left out of the report.',
    );
    expect(sectionCount(out)).toBe(0);
  });
});

const sectionOf = (out: string) => out.slice(out.indexOf('data-site-section'));
/** The text of the page: tags out, the empty comments of renderToString out. */
const textOf = (out: string) =>
  out
    .replace(/<!-- -->/g, '')
    .replace(/&#x27;/g, "'")
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ');

describe('ClientReportView: one site with tracking', () => {
  const out = html(report([site(1)]));

  it('prints the parts in order: AI readiness, Issues found, work, AI visibility, places', () => {
    const body = textOf(sectionOf(out));
    const at = [
      'AI readiness',
      'Issues found',
      "Agency's work",
      'AI visibility',
      'Where to add your site',
    ].map((t) => body.indexOf(t));
    for (const i of at) expect(i).toBeGreaterThan(-1);
    expect([...at].sort((x, y) => x - y)).toEqual(at);
    expect(sectionCount(out)).toBe(1);
  });

  it('shows every engine with the range, this period and the period before', () => {
    for (const label of ['ChatGPT', 'Google AI Overview', 'Google AI Mode', 'Gemini']) {
      expect(out).toContain(label);
    }
    expect(out).toContain('28-52%');
    expect(out).toContain('40%');
    expect(out).toContain('30%');
    expect(out).toContain('+10 points');
  });

  it('shows the places and each plan with its status and its Prove line', () => {
    expect(out).toContain('Best CRM tools');
    expect(out).toContain('reddit.com');
    expect(out).toContain('Get listed in the CRM roundup');
    expect(out).toContain('Done');
    expect(out).toContain('Names you');
    expect(out).toContain('Reply in the CRM thread');
    expect(out).toContain('Plan ready');
  });
});

describe('ClientReportView: the audit of a site', () => {
  const text = textOf(sectionOf(html(report([site(1)]))));

  it('shows the score and the change since the earlier scan', () => {
    expect(text).toContain('72 of 100');
    expect(text).toContain('+6 since Nov 20, 2026');
  });

  it('shows the open issues, the counts and the top list with pages, category and severity', () => {
    expect(text).toContain('6 open issues');
    expect(text).toContain('Critical 1');
    expect(text).toContain('Medium 3');
    expect(text).toContain('Crawlability 1');
    expect(text).toContain('Agent readiness 1');
    expect(text).toContain('Allow AI crawlers');
    expect(text).toContain('Filler Words');
    expect(text).toContain('4 pages');
  });

  it("shows the agency's work: fixes with pages and date, totals and open regressions", () => {
    expect(text).toContain('Fixed in the last 28 days 3');
    expect(text).toContain('Fixed since the start 9');
    expect(text).toContain('Open regressions 1');
    expect(text).toContain('Add an llms.txt file');
    expect(text).toContain('3 pages');
    expect(text).toContain('Dec 10, 2026');
    expect(text).toContain('Back since Dec 18, 2026');
    expect(text).not.toContain('Invalid Date');
  });

  it('says how many fixed pages the list leaves out, or fixes when a hidden rule is site-wide', () => {
    const more = (count: number, pages: number | null) =>
      textOf(
        sectionOf(
          html(
            report([
              site(1, {
                audit: audit({ fixedInPeriodMore: { count, pages }, fixedInPeriodTotal: 20 }),
              }),
            ]),
          ),
        ),
      );
    expect(more(4, 4)).toContain('and 4 more pages');
    expect(more(1, 1)).toContain('and 1 more page');
    expect(more(6, null)).toContain('and 6 more fixes');
    expect(more(1, null)).toContain('and 1 more fix');
    expect(text).not.toMatch(/and \d+ more/);
  });

  it('shows Site-wide in place of a page count, in the issues, the fixes and the regressions', () => {
    const t = textOf(
      sectionOf(
        html(
          report([
            site(1, {
              audit: audit({
                topOpen: [
                  {
                    ruleId: 'robots',
                    label: 'AI Access Rules',
                    severity: 'high',
                    category: 'crawlability',
                    pages: null,
                  },
                ],
                fixedInPeriod: [
                  { ruleId: 'map', label: 'Site Map', pages: null, date: '2026-12-10' },
                ],
              }),
            }),
          ]),
        ),
      ),
    );
    expect(t).toContain('AI Access Rules');
    expect(t).toContain('Site-wide');
    expect(t).not.toMatch(/AI Access Rules\s*1 page/);
  });
});

describe('ClientReportView: the audit edge cases', () => {
  const empty = audit({
    score: null,
    scoreThen: null,
    scoreThenAt: null,
    open: 0,
    bySeverity: { critical: 0, high: 0, medium: 0, low: 0 },
    byCategory: { content: 0, crawlability: 0, discovery: 0, agent_readiness: 0 },
    topOpen: [],
    fixedInPeriod: [],
    fixedInPeriodMore: { count: 0, pages: 0 },
    fixedInPeriodTotal: 0,
    fixedSinceStart: 0,
    regressions: [],
    regressionsOpen: 0,
  });

  it('a site with no scan says so and still has the 3 audit parts', () => {
    const t = textOf(sectionOf(html(report([site(1, { audit: empty })]))));
    expect(t).toContain('No scan yet.');
    expect(t).toContain('No open issues.');
    expect(t).toContain('No fixes checked in the last 28 days.');
    expect(t).toContain('Fixed since the start 0');
    expect(t).not.toContain('By severity');
    expect(t).not.toContain('of 100');
  });

  it('a score with no earlier scan has no change line', () => {
    const t = textOf(
      sectionOf(html(report([site(1, { audit: audit({ scoreThen: null, scoreThenAt: null }) })]))),
    );
    expect(t).toContain('72 of 100');
    expect(t).not.toContain('since Nov');
  });

  it('a site with no tracking has the 3 audit parts, the not-tracked line and no places', () => {
    const out = html(report([site(1, { visibility: null, gaps: null })]));
    const t = textOf(sectionOf(out));
    expect(t).toContain('AI readiness');
    expect(t).toContain('Issues found');
    expect(t).toContain("Agency's work");
    expect(t).toContain('72 of 100');
    expect(t).toContain('AI visibility is not tracked for this site.');
    expect(t).not.toContain('Where to add your site');
    expect(out).not.toContain('ChatGPT');
  });
});

describe('ClientReportView: the cover totals', () => {
  const cover = (data: ClientReportData) => textOf(html(data).split('data-site-section')[0]);

  it('shows the average score, its change and the open issues', () => {
    const t = cover(report([site(1), site(2)]));
    // Each number next to its own label, so a number in another stat cannot pass for it.
    expect(t).toMatch(/\b72\s+AI readiness\b/);
    expect(t).toContain('Up 6 points in 28 days');
    expect(t).toMatch(/\b12\s+Open issues\b/);
    expect(t).toContain('Fixes in the last 28 days');
    expect(COVER_FIXES_LABEL).toBe(`Fixes in the last ${CLIENT_REPORT_DAYS} days`);
    expect(t).not.toContain('Verified fixes');
  });

  it('says there is no score when no site has a scan, and no comparison when there is none', () => {
    const none = { ...report([site(1)]) };
    none.totals = {
      ...none.totals,
      score: { current: null, change: null, comparedSites: 0, scoredSites: 0 },
    };
    expect(cover(none)).toContain('No scan yet');
    const young = { ...report([site(1)]) };
    young.totals = {
      ...young.totals,
      score: { current: 72, change: null, comparedSites: 0, scoredSites: 2 },
    };
    expect(cover(young)).toContain('No earlier scan to compare');
  });
});

describe('ClientReportView: 50 sites', () => {
  const data = report(Array.from({ length: 50 }, (_, i) => site(i + 1)));

  it('prints 50 site sections', () => {
    const out = html(data);
    expect(sectionCount(out)).toBe(50);
    expect(out).toContain('site50.example.com');
  });

  it('has no GenReady text anywhere in the white-label variant', () => {
    expect(html(data, WL)).not.toMatch(/genready/i);
  });
});

describe('ClientReportView: branding', () => {
  it('uses the logo and the accent of the agency', () => {
    const branding = parsePrintBranding(
      '?wl=1&brand=Acme&color=%231d4ed8&logo=/attached_assets/uploads/acme.png',
    );
    const out = html(report([site(1)]), branding);
    expect(out).toContain('/attached_assets/uploads/acme.png');
    expect(out).toContain('#1d4ed8');
    expect(out).not.toMatch(/genready/i);
  });

  it('names GenReady in the standard variant', () => {
    expect(html(report([site(1)]), STD)).toMatch(/genready/i);
  });

  it('names a place that has neither a title nor a host by what to do', () => {
    const bare = site(1, {
      gaps: { weekStart: null, top: [place({ title: null, host: '' })], plans: [] },
    });
    expect(html(report([bare]))).toContain('Ask to be listed');
  });

  it('shows the display name when a site has one', () => {
    const out = html(report([site(1, { displayName: 'Main shop' })]));
    expect(out).toContain('Main shop');
    expect(out).toContain('site1.example.com');
  });
});

describe('ClientReportView: ready flag', () => {
  it('sets data-print-ready when the data is in, and not before', () => {
    expect(html(report([site(1)]))).toContain('data-print-ready="true"');
    const waiting = renderToString(
      <ClientReportView data={report([site(1)])} branding={WL} ready={false} />,
    );
    expect(waiting).not.toContain('data-print-ready');
  });
});

describe('report text helpers', () => {
  it('prints a day and a timestamp as the same UTC day', () => {
    expect(shortDay('2026-12-18')).toBe('Dec 18, 2026');
    expect(shortDay('2026-12-18T23:59:59.000Z')).toBe('Dec 18, 2026');
  });

  it('words the change in points', () => {
    expect(changeText(40, 30)).toBe('+10 points');
    expect(changeText(30, 40)).toBe('-10 points');
    expect(changeText(40.2, 40.4)).toBe('No change');
    expect(changeText(null, 30)).toBe('-');
    expect(changeText(40, null)).toBe('-');
  });

  it('words the change of the average score in points of the 0 to 100 scale', () => {
    const score = (
      current: number | null,
      change: number | null,
      comparedSites: number,
      scoredSites: number,
    ) => ({ current, change, comparedSites, scoredSites });
    // All sites compared: no "for K of M" tail.
    expect(scoreTrendText(score(72, 6, 4, 4))).toBe(`Up 6 points in ${CLIENT_REPORT_DAYS} days`);
    expect(scoreTrendText(score(65, -1, 2, 2))).toBe('Down 1 point in 28 days');
    expect(scoreTrendText(score(66, 0, 1, 1))).toBe('No change in 28 days');
    // Only some sites have a score 28 days ago.
    expect(scoreTrendText(score(70, 6, 3, 4))).toBe('Up 6 points in 28 days, for 3 of 4 sites');
    expect(scoreTrendText(score(70, 10, 1, 2))).toBe('Up 10 points in 28 days, for 1 of 2 sites');
    expect(scoreTrendText(score(70, -3, 1, 2))).toBe('Down 3 points in 28 days, for 1 of 2 sites');
    expect(scoreTrendText(score(70, 0, 1, 3))).toBe('No change in 28 days, for 1 of 3 sites');
    // No site has both scores: no trend.
    expect(scoreTrendText(score(66, null, 0, 2))).toBe('No earlier scan to compare');
    expect(scoreTrendText(score(null, null, 0, 0))).toBe('No scan yet');
    expect(scoreTrendText(score(72, 6, 2, 2))).not.toMatch(/from \d/);
  });

  it('words the Prove signal of a plan', () => {
    expect(proveText('article', prove({ state: 'named' }))).toBe('Names you');
    expect(proveText('article', prove({ state: 'not_named' }))).toBe('Does not name you yet');
    expect(proveText('article', prove({ state: 'waiting' }))).toBe('First check within a week');
    expect(proveText('listen_thread', prove({ state: 'live' }))).toBe('Your reply is live');
    expect(proveText('article', null)).toBeNull();
  });
});

describe('ClientReportView: white-label without a brand name', () => {
  const NO_BRAND = parsePrintBranding('?wl=1&brand=&color=%231d4ed8&client=Northwind');
  const out = html(report([site(1)]), NO_BRAND);

  it('renders no person name, no GenReady and no prepared-by line', () => {
    expect(out).not.toMatch(/kris|petkov/i);
    expect(out).not.toMatch(/genready/i);
    expect(out).not.toContain('Prepared by');
  });

  it('keeps the title, the client and the layout spacer', () => {
    expect(out).toContain('AI Visibility Report');
    expect(out).toContain('Northwind');
    expect(out).toContain('data-wordmark-spacer');
  });

  it('shows the logo and no prepared-by line when only a logo is set', () => {
    const branding = parsePrintBranding(
      '?wl=1&brand=&logo=%2Fattached_assets%2Fuploads%2Flogos%2Fa.png&client=Northwind',
    );
    const withLogo = html(report([site(1)]), branding);
    expect(withLogo).toContain('/attached_assets/uploads/logos/a.png');
    expect(withLogo).toContain('alt="Logo"');
    expect(withLogo).not.toContain('Prepared by');
  });
});
