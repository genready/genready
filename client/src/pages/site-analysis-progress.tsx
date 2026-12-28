import { useParams, useSearch, Link } from 'wouter';
import { SiteAnalysisRunnerPanel } from '../components/site-analysis-runner-panel';
import { sitePath } from '@/lib/app-paths';
import { useAuth } from '@/hooks/use-auth';
import { getSiteAnalysisPageCap } from '@shared/plans';

export default function SiteAnalysisProgressPage() {
  const { id } = useParams<{ id: string }>();
  const searchString = useSearch();
  const saId = new URLSearchParams(searchString).get('sa') ?? undefined;
  const { user } = useAuth();
  const planCap = getSiteAnalysisPageCap(user?.plan);

  return (
    <div className="max-w-5xl mx-auto p-6">
      <div className="mb-4">
        <Link href={sitePath(id)} className="text-sm text-gray-500 hover:text-gray-700">
          &larr; Back to site report
        </Link>
      </div>
      {saId ? (
        <SiteAnalysisRunnerPanel siteAnalysisId={saId} planCap={planCap} />
      ) : (
        <div className="py-8 text-sm text-gray-500">Missing site analysis id.</div>
      )}
    </div>
  );
}
