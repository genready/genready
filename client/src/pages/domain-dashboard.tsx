import { useParams, useLocation, Link } from 'wouter';
import { useDomain, useStartSiteAnalysis, useSiteAnalysis } from '../hooks/use-domains';
import { DomainScoreCard } from '../components/domain-score-card';
import { RankedPagesTable } from '../components/ranked-pages-table';
import { useDashboardContext } from '@/contexts/dashboard-context';
import { DomainIssuesSection } from '../components/domain-issues-section';

export default function DomainDashboardPage() {
  const { id } = useParams<{ id: string }>();
  const [, navigate] = useLocation();
  const { insideDashboard } = useDashboardContext();
  const { data: domainData, isLoading } = useDomain(id);
  const { mutate: startAnalysis, isPending: starting } = useStartSiteAnalysis(id ?? '');

  const latest = domainData?.latestSiteAnalysis ?? null;
  const { data: latestDetail } = useSiteAnalysis(latest?.id);

  if (isLoading || !domainData) {
    return <div className="max-w-5xl mx-auto p-6 text-gray-500">Loading...</div>;
  }

  const { domain } = domainData;

  return (
    <div className="max-w-5xl mx-auto p-6">
      <div className="mb-4">
        <Link
          href={insideDashboard ? '/dashboard/domains' : '/domains'}
          className="text-sm text-gray-500 hover:text-gray-700"
        >
          &larr; Domains
        </Link>
      </div>
      <div className="flex justify-between items-center mb-6">
        <div>
          <h1 className="text-2xl font-semibold">{domain.hostname}</h1>
          <div className="text-sm text-gray-500 mt-1">
            {domain.verificationStatus === 'verified' ? 'Verified' : 'Not verified'}
          </div>
        </div>
        <button
          className="px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 disabled:opacity-50"
          disabled={starting}
          onClick={() =>
            startAnalysis(undefined, {
              onSuccess: (res) =>
                navigate(
                  insideDashboard
                    ? `/dashboard/domains/${id}/analyze?sa=${res.siteAnalysisId}`
                    : `/domains/${id}/analyze?sa=${res.siteAnalysisId}`,
                ),
            })
          }
        >
          {starting ? 'Starting...' : 'Run site analysis'}
        </button>
      </div>

      <DomainScoreCard
        overall={latest?.aggregateScores?.overall}
        content={latest?.aggregateScores?.content}
        crawlability={latest?.aggregateScores?.crawlability}
      />

      {latest?.id && latest.status === 'complete' && (
        <div className="mt-8">
          <DomainIssuesSection siteAnalysisId={latest.id} />
        </div>
      )}

      {latestDetail?.pages && latestDetail.pages.length > 0 && (
        <div className="mt-8">
          <h2 className="text-lg font-semibold mb-3">Pages &mdash; worst first</h2>
          <RankedPagesTable pages={latestDetail.pages} />
        </div>
      )}
    </div>
  );
}
