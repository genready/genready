import { useState } from 'react';
import { useParams, useLocation, Link } from 'wouter';
import { useDomain, useStartSiteAnalysis, useSiteAnalysis } from '../hooks/use-domains';
import { DomainScoreCard } from '../components/domain-score-card';
import { RankedPagesTable } from '../components/ranked-pages-table';
import { DomainIssuesSection } from '../components/domain-issues-section';
import { DomainIssuesTrend } from '../components/domain-issues-trend';
import { SiteAnalysisDeltaCard } from '../components/site-analysis-delta-card';
import { DomainVerificationModal } from '../components/domain-verification-modal';
import { ShieldCheck } from 'lucide-react';

export default function DomainDashboardPage() {
  const { id } = useParams<{ id: string }>();
  const [, navigate] = useLocation();
  const { data: domainData, isLoading } = useDomain(id);
  const { mutate: startAnalysis, isPending: starting } = useStartSiteAnalysis(id ?? '');
  const [verifyOpen, setVerifyOpen] = useState(false);

  const latest = domainData?.latestSiteAnalysis ?? null;
  const { data: latestDetail } = useSiteAnalysis(latest?.id);

  if (isLoading || !domainData) {
    return <div className="max-w-5xl mx-auto p-6 text-gray-500">Loading...</div>;
  }

  const { domain } = domainData;
  const isUnverified = domain.verificationStatus !== 'verified';

  return (
    <div className="max-w-5xl mx-auto p-6">
      <div className="mb-4">
        <Link href="/domains" className="text-sm text-gray-500 hover:text-gray-700">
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
              onSuccess: (res) => navigate(`/domains/${id}/analyze?sa=${res.siteAnalysisId}`),
            })
          }
        >
          {starting ? 'Starting...' : 'Run site analysis'}
        </button>
      </div>

      {isUnverified && (
        <div className="mb-6 border border-amber-200 bg-amber-50 rounded-2xl px-5 py-4 flex items-start gap-4">
          <ShieldCheck className="h-5 w-5 text-amber-600 shrink-0 mt-0.5" />
          <div className="flex-1 min-w-0">
            <div className="text-sm font-semibold text-amber-900">Unverified domain</div>
            <div className="text-sm text-amber-800 mt-0.5">
              Site analyses are capped while this domain is unverified. Verify ownership via
              DNS, meta tag, or a file upload to unlock unlimited single-page scans and higher
              frequency.
            </div>
          </div>
          <button
            className="text-sm font-medium text-amber-900 bg-white hover:bg-amber-100 border border-amber-300 rounded-lg px-3 py-1.5 whitespace-nowrap"
            onClick={() => setVerifyOpen(true)}
          >
            Verify now
          </button>
        </div>
      )}

      <DomainScoreCard
        overall={latest?.aggregateScores?.overall}
        content={latest?.aggregateScores?.content}
        crawlability={latest?.aggregateScores?.crawlability}
      />

      {latest?.id && latest.status === 'complete' && (
        <div className="mt-8">
          <SiteAnalysisDeltaCard
            siteAnalysisId={latest.id}
            watermark={latest.completedAt ?? latest.id}
          />
        </div>
      )}

      {latest?.id && latest.status === 'complete' && id && (
        <div className="mt-8">
          <DomainIssuesSection
            siteAnalysisId={latest.id}
            domainId={id}
            watermark={latest.completedAt ?? latest.id}
          />
        </div>
      )}

      {id && (
        <div className="mt-8">
          <DomainIssuesTrend domainId={id} watermark={latest?.completedAt ?? latest?.id ?? null} />
        </div>
      )}

      {latestDetail?.pages && latestDetail.pages.length > 0 && (
        <div className="mt-8">
          <h2 className="text-lg font-semibold mb-3">Pages &mdash; worst first</h2>
          <RankedPagesTable pages={latestDetail.pages} />
        </div>
      )}

      {verifyOpen && (
        <DomainVerificationModal
          domain={domain}
          open={verifyOpen}
          onClose={() => setVerifyOpen(false)}
        />
      )}
    </div>
  );
}
