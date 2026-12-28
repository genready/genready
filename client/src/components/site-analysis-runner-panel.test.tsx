import { describe, it, expect, vi } from 'vitest';
import { renderToString } from 'react-dom/server';

const { state } = vi.hoisted(() => ({ state: { data: null as any, isError: false } }));

vi.mock('../hooks/use-domains', () => {
  const mutation = () => ({ mutate: vi.fn(), isPending: false });
  return {
    useSiteAnalysis: () => ({ data: state.data, isError: state.isError, refetch: vi.fn() }),
    useCurateSiteAnalysis: mutation,
    useCurateSections: mutation,
    usePauseSiteAnalysis: mutation,
    useResumeSiteAnalysis: mutation,
  };
});
vi.mock('./ranked-pages-table', () => ({ RankedPagesTable: () => <table /> }));
vi.mock('wouter', () => ({
  Link: ({ href, children, className }: any) => (
    <a href={href} className={className}>
      {children}
    </a>
  ),
}));

import { SiteAnalysisRunnerPanel } from './site-analysis-runner-panel';

const render = (status: string, hideWhenComplete = false, over = {}) => {
  state.data = {
    siteAnalysis: {
      id: 'sa-1',
      domainId: 'd-1',
      kind: 'full',
      status,
      totalPages: 10,
      completedPages: status === 'complete' ? 10 : 4,
      failedPages: 0,
      createdAt: '2026-12-23T10:00:00Z',
      errorMessage: status === 'failed' ? 'This site does not allow GenReadyBot.' : null,
      ...over,
    },
    pages: [{ id: 'p1' }],
  };
  return renderToString(
    <SiteAnalysisRunnerPanel siteAnalysisId="sa-1" hideWhenComplete={hideWhenComplete} />,
  );
};

describe('SiteAnalysisRunnerPanel', () => {
  it('says when the scan does not load, in place of "Loading" without an end', () => {
    state.data = null;
    state.isError = true;
    const html = renderToString(<SiteAnalysisRunnerPanel siteAnalysisId="sa-1" />);
    state.isError = false;
    expect(html).toContain('Could not load this site scan.');
    expect(html).toContain('Try again');
    expect(html).not.toContain('Loading');
  });

  it('shows a button to the site report when the run is complete', () => {
    const html = render('complete');
    expect(html).toContain('Analysis complete');
    expect(html).toMatch(/<a href="\/dashboard\/domains\/d-1"[^>]*>View site report/);
  });

  it('shows the reason when the run did not scan the site', () => {
    expect(render('failed')).toContain('This site does not allow GenReadyBot.');
  });

  it('shows no report button while the run is still going', () => {
    expect(render('analyzing')).not.toContain('View site report');
  });

  it('says how many pages could not be scanned', () => {
    const html = render('complete', false, { completedPages: 9, failedPages: 1 });
    expect(html.replace(/<!-- -->/g, '')).toContain('9 / 10 pages analyzed');
    expect(html).toContain('1 page could not be scanned.');
    expect(render('complete')).not.toContain('could not be scanned');
  });

  it('counts a failed page as done in the progress bar', () => {
    expect(render('analyzing', false, { completedPages: 4, failedPages: 1 })).toContain(
      'width:50%',
    );
  });
});
