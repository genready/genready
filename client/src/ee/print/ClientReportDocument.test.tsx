/**
 * The client report as a print document, rendered with renderToString in node
 * (the same condition as SiteReportDocument.test.tsx). The data fetch lives in
 * the default export and is not tested here: ClientReportView is pure.
 */
import { describe, expect, it } from 'vitest';
import { renderToString } from 'react-dom/server';
import type { ClientReportData, ClientReportSite, PeriodShare } from '@shared/ee/clientReport';
import { AI_ENGINES } from '@shared/aiTracking';
import type { GapPlace, ProveView } from '@shared/aiGapTypes';
import { parsePrintBranding } from '@/print/branding-context';
import { ClientReportView } from './ClientReportDocument';
import { changeText, proveText, shortDay } from './report-text';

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
  fixes: {
    verified: [
      {
        ruleId: 'llms-txt',
        label: 'Add an llms.txt file',
        primaryUrl: 'https://x.test/',
        date: '2026-12-10',
      },
    ],
    regressions: [
      {
        ruleId: 'robots',
        label: 'Allow AI crawlers',
        primaryUrl: null,
        regressedAt: '2026-12-18T09:30:00.000Z',
      },
    ],
  },
  ...over,
});

const report = (sites: ClientReportSite[]): ClientReportData => ({
  clientName: 'Northwind',
  periodStart: '2026-12-01',
  periodEnd: '2026-12-22',
  totals: {
    sites: sites.length,
    visibility: { current: 40, previous: 30 },
    fixes: sites.length,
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

describe('ClientReportView: one site with tracking', () => {
  const out = html(report([site(1)]));

  it('prints the 3 parts in order', () => {
    const a = out.indexOf('AI visibility');
    const b = out.indexOf('Where to add your site');
    const c = out.indexOf('Fixes');
    expect(a).toBeGreaterThan(-1);
    expect(b).toBeGreaterThan(a);
    expect(c).toBeGreaterThan(b);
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

  it('lists the verified fixes and the open regressions', () => {
    expect(out).toContain('Add an llms.txt file');
    expect(out).toContain('Allow AI crawlers');
    // The server sends the regression time as a timestamp, the fix date as a day.
    expect(out).toContain('Dec 18, 2026');
    expect(out).toContain('Dec 10, 2026');
    expect(out).not.toContain('Invalid Date');
  });
});

describe('ClientReportView: one site without tracking', () => {
  it('shows the fixes and the not-tracked line only', () => {
    const out = html(report([site(1, { visibility: null, gaps: null })]));
    expect(out).toContain('AI visibility is not tracked for this site.');
    expect(out).toContain('Add an llms.txt file');
    expect(out).not.toContain('Where to add your site');
    expect(out).not.toContain('ChatGPT');
  });

  it('says so when a tracked site has no fix and no regression', () => {
    const out = html(report([site(1, { fixes: { verified: [], regressions: [] } })]));
    expect(out).toContain('No fix was verified in the last 28 days.');
    expect(out).toContain('No open regressions.');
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
