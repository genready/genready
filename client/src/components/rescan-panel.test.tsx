import { describe, it, expect, vi } from 'vitest';
import { renderToString } from 'react-dom/server';
import type { RescanView } from '@shared/rescan';

const { state } = vi.hoisted(() => ({
  state: { view: null as RescanView | null, isError: false },
}));

vi.mock('../hooks/use-domains', () => ({
  useRescan: () => ({ data: state.view, isLoading: false, isError: state.isError }),
  useResumeSiteAnalysis: () => ({ mutate: vi.fn(), isPending: false }),
  useStartTargetedAnalysis: () => ({ mutate: vi.fn(), isPending: false }),
}));
vi.mock('../hooks/use-toast', () => ({ useToast: () => ({ toast: vi.fn() }) }));
vi.mock('wouter', () => ({
  Link: ({ href, children, className }: any) => (
    <a href={href} className={className}>
      {children}
    </a>
  ),
  useLocation: () => ['/', vi.fn()],
}));

import { RescanPanel, siteScoreChange } from './rescan-panel';

const page = (
  url: string,
  verdict: any,
  before: number | null,
  after: number | null,
  problem?: string,
) => ({
  url,
  verdict,
  before: before == null ? null : { reportId: 'o', score: before, hasIssue: true, problem: 'p' },
  after:
    after == null
      ? null
      : {
          reportId: `n-${url.slice(-1)}`,
          score: after,
          hasIssue: verdict === 'still_failing',
          problem: problem ?? null,
        },
});

const view = (over: Partial<RescanView> = {}): RescanView => ({
  id: 'sa-1',
  domainId: 'd-1',
  status: 'complete',
  createdAt: '2026-10-08T15:00:00Z',
  issue: { metric: 'Schema Markup', title: 'Schema Markup' },
  pages: [
    page('https://x.com/a', 'fixed', 84, 91),
    page('https://x.com/b', 'still_failing', 80, 80, 'No Article schema found.'),
  ],
  otherPages: 36,
  siteScore: { before: 95.1, after: 95.6 },
  ...over,
});

const render = (v: RescanView, hide = false) => {
  state.view = v;
  // Server rendering puts <!-- --> between adjacent text parts.
  return renderToString(<RescanPanel siteAnalysisId="sa-1" hideWhenComplete={hide} />).replace(
    /<!-- -->/g,
    '',
  );
};

describe('RescanPanel', () => {
  it('keeps the results when one request fails, and says so only without results', () => {
    state.isError = true;
    const withResults = render(view());
    state.view = null;
    const without = renderToString(<RescanPanel siteAnalysisId="sa-1" />);
    state.isError = false;
    expect(withResults).toContain('Re-scan: Schema Markup');
    expect(withResults).not.toContain('Could not load');
    expect(without).toContain('Could not load this re-scan.');
  });

  it('says that there is no score when no page could be scanned', () => {
    const pages = [page('https://x.com/a', 'error', null, null)];
    const html = render(
      view({ status: 'failed', pages, siteScore: { before: null, after: null } }),
    );
    expect(html).toContain('We could not scan any page of this website, so there is no score.');
    expect(html).not.toContain('Site score');
    expect(render(view())).not.toContain('there is no score');
  });

  it('names the issue and lists only the re-scanned pages with their result', () => {
    const html = render(view());
    expect(html).toContain('Re-scan: Schema Markup');
    expect(html).toContain('Checking the 2 pages you fixed');
    expect(html).toContain('/a');
    expect(html).toContain('Fixed');
    expect(html).toContain('Still failing');
    expect(html).toContain('No Article schema found.');
    expect(html).toContain('84 → 91');
    expect(html).toContain('href="/dashboard/report/n-a"');
  });

  it('closes with the site score and the next steps', () => {
    const html = render(view());
    expect(html).toContain('Site score 95.1 → 95.6 (+0.5)');
    expect(html).toContain('the other 36 pages keep their last results');
    expect(html).toContain('Re-scan the 1 failing page');
    expect(html).toContain('Back to site report');
  });

  it('has no Pause button while it runs, and no closing summary yet', () => {
    const html = render(
      view({ status: 'analyzing', pages: [page('https://x.com/a', 'checking', 84, null)] }),
    );
    expect(html).not.toContain('Pause');
    expect(html).toContain('0 of 1 checked');
    expect(html).not.toContain('Back to site report');
  });

  it('offers Resume for a re-scan that was paused', () => {
    expect(render(view({ status: 'paused' }))).toContain('Resume');
  });

  it('steps aside on the site page once done', () => {
    expect(render(view(), true)).toBe('');
  });

  it('spells out small site score changes', () => {
    expect(siteScoreChange(95.23, 95.15)).toBe('95.2 → 95.2 (−0.1)');
    expect(siteScoreChange(95.23, 95.25)).toBe('95.2 → 95.3 (+<0.1)');
    expect(siteScoreChange(90, 90)).toBe('90.0 → 90.0 (no change)');
    expect(siteScoreChange(null, 90)).toBe('- → 90.0');
  });
});
