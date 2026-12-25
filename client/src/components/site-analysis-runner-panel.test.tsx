import { describe, it, expect, vi } from 'vitest';
import { renderToString } from 'react-dom/server';

const { state } = vi.hoisted(() => ({ state: { data: null as any } }));

vi.mock('../hooks/use-domains', () => {
  const mutation = () => ({ mutate: vi.fn(), isPending: false });
  return {
    useSiteAnalysis: () => ({ data: state.data, isLoading: false }),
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

const render = (status: string, hideWhenComplete = false) => {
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
    },
    pages: [{ id: 'p1' }],
  };
  return renderToString(
    <SiteAnalysisRunnerPanel siteAnalysisId="sa-1" hideWhenComplete={hideWhenComplete} />,
  );
};

describe('SiteAnalysisRunnerPanel', () => {
  it('shows a button to the site report when the run is complete', () => {
    const html = render('complete');
    expect(html).toContain('Analysis complete');
    expect(html).toMatch(/<a href="\/domains\/d-1"[^>]*>View site report/);
  });

  it('shows the reason when the run did not scan the site', () => {
    expect(render('failed')).toContain('This site does not allow GenReadyBot.');
  });

  it('shows no report button while the run is still going', () => {
    expect(render('analyzing')).not.toContain('View site report');
  });
});
