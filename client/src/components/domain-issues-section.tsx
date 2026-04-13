import { useLocation } from 'wouter';
import { useSiteAnalysisIssues, useStartTargetedAnalysis } from '../hooks/use-domains';
import { IssueCard } from './issue-card';

interface Props {
  siteAnalysisId: string | undefined;
  domainId: string;
  watermark?: string | null;
}

export function DomainIssuesSection({ siteAnalysisId, domainId, watermark }: Props) {
  const { data, isLoading } = useSiteAnalysisIssues(siteAnalysisId, watermark);
  const { mutate: rescan, isPending: rescanPending } = useStartTargetedAnalysis(domainId);
  const [, navigate] = useLocation();

  if (!siteAnalysisId) return null;
  if (isLoading) {
    return <div className="text-sm text-gray-500 py-4">Computing issues...</div>;
  }

  const issues = data?.issues ?? [];

  if (issues.length === 0) {
    return (
      <div className="border border-green-200 bg-green-50 rounded-xl p-4 flex items-center gap-3">
        <svg
          width="20"
          height="20"
          viewBox="0 0 20 20"
          fill="currentColor"
          className="text-green-600 flex-shrink-0"
        >
          <path d="M10 18a8 8 0 1 0 0-16 8 8 0 0 0 0 16zm3.7-9.3a1 1 0 0 0-1.4-1.4L9 10.6 7.7 9.3a1 1 0 0 0-1.4 1.4l2 2a1 1 0 0 0 1.4 0l4-4z" />
        </svg>
        <span className="text-sm font-medium text-green-800">
          No issues detected across analyzed pages.
        </span>
      </div>
    );
  }

  function handleRescan(urls: string[]) {
    rescan(urls, {
      onSuccess: (res) => {
        navigate(`/domains/${domainId}/analyze?sa=${res.siteAnalysisId}`);
      },
    });
  }

  return (
    <div>
      <h2 className="text-lg font-semibold mb-3">Issues &mdash; {issues.length} found</h2>
      <div className="space-y-2">
        {issues.map((issue) => (
          <IssueCard
            key={`${issue.category}-${issue.metric}`}
            issue={issue}
            onRescan={handleRescan}
            rescanPending={rescanPending}
          />
        ))}
      </div>
    </div>
  );
}
