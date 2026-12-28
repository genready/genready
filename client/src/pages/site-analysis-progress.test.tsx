import { describe, expect, it, vi } from 'vitest';
import { renderToString } from 'react-dom/server';
import { Router } from 'wouter';
import { AppPage } from '@/components/app-page';
import SiteAnalysisProgressPage from './site-analysis-progress';

vi.mock('@/hooks/use-auth', () => ({ useAuth: () => ({ user: null }) }));
vi.mock('@/components/site-analysis-runner-panel', () => ({
  SiteAnalysisRunnerPanel: ({ siteAnalysisId }: { siteAnalysisId: string }) => (
    <p>{siteAnalysisId}</p>
  ),
}));

const html = (search: string) =>
  renderToString(
    <Router ssrPath="/dashboard/domains/7/analyze" ssrSearch={search}>
      <SiteAnalysisProgressPage />
    </Router>,
  );

describe('SiteAnalysisProgressPage', () => {
  it('has the head and the width of the other app pages', () => {
    const expected = renderToString(
      <AppPage title="Site scan">
        <p>9</p>
      </AppPage>,
    );
    expect(html('sa=9')).toBe(expected);
  });

  it('says so when the address has no scan', () => {
    expect(html('')).toContain('Missing site scan id.');
  });
});
