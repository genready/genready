import { useState } from 'react';
import { Link, useLocation } from 'wouter';
import { useQuery } from '@tanstack/react-query';
import { apiRequest } from '@/lib/queryClient';
import { useUsage } from '@/hooks/use-usage';
import { useDomainsList } from '@/hooks/use-domains';
import { analyzeUrl } from '@/lib/api';

interface RecentReport {
  id: string;
  url: string;
  status: string;
  finalScores: { overall?: number } | null;
  createdAt: string;
}

export function DashboardOverview() {
  const { data: usage } = useUsage();
  const { data: domainsData } = useDomainsList();
  const { data: recentData } = useQuery({
    queryKey: ['/api/my-reports', 'recent-5'],
    queryFn: async () => {
      const res = await apiRequest('/api/my-reports?limit=5&offset=0', 'GET');
      return res.json() as Promise<{ reports: RecentReport[]; total: number }>;
    },
  });

  const [url, setUrl] = useState('');
  const [scanning, setScanning] = useState(false);
  const [, navigate] = useLocation();

  const domains = domainsData?.domains ?? [];
  const recent = recentData?.reports ?? [];

  async function handleQuickScan(e: React.FormEvent) {
    e.preventDefault();
    if (!url.trim()) return;
    setScanning(true);
    try {
      let fullUrl = url.trim();
      if (!/^https?:\/\//i.test(fullUrl)) fullUrl = `https://${fullUrl}`;
      const { jobId } = await analyzeUrl(fullUrl);
      navigate(`/report/${jobId}`);
    } catch {
      // error handled by the form
    } finally {
      setScanning(false);
    }
  }

  return (
    <div className="max-w-4xl mx-auto p-6 space-y-6">
      <h1 className="text-2xl font-semibold">Dashboard</h1>

      {/* Row 1: Plan + usage */}
      {usage && (
        <div className="border border-gray-200 rounded-xl p-4 flex items-center justify-between">
          <div>
            <span className="text-sm font-medium bg-blue-100 text-blue-800 px-2 py-0.5 rounded">
              {usage.plan?.charAt(0).toUpperCase() + usage.plan?.slice(1)} plan
            </span>
            <span className="text-sm text-gray-600 ml-3">
              {usage.isUnlimited
                ? 'Unlimited scans'
                : `${usage.used} / ${usage.limit} scans used this month`}
            </span>
          </div>
          {!usage.isUnlimited && usage.plan !== 'business' && (
            <Link href="/pricing" className="text-sm text-blue-600 hover:underline">
              Upgrade
            </Link>
          )}
        </div>
      )}

      {/* Row 2: Domains grid */}
      {domains.length > 0 ? (
        <div>
          <h2 className="text-lg font-semibold mb-3">Your domains</h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {domains.map((d) => (
              <Link
                key={d.id}
                href={`/domains/${d.id}`}
                className="border border-gray-200 rounded-xl p-4 hover:border-gray-300 transition-colors block"
              >
                <div className="text-sm font-medium text-gray-800">{d.hostname}</div>
                <div className="text-xs text-gray-500 mt-1">
                  {d.verificationStatus === 'verified' ? 'Verified' : 'Not verified'}
                </div>
              </Link>
            ))}
          </div>
        </div>
      ) : (
        <div className="border border-dashed border-gray-300 rounded-xl p-6 text-center">
          <div className="text-gray-600 mb-2">No domains registered</div>
          <div className="text-sm text-gray-500">
            Add a domain to run full site analysis and get an AI readiness score for your entire
            site.
          </div>
        </div>
      )}

      {/* Row 3: Recent scans */}
      {recent.length > 0 && (
        <div>
          <h2 className="text-lg font-semibold mb-3">Recent scans</h2>
          <div className="border border-gray-200 rounded-xl divide-y divide-gray-100">
            {recent.map((r) => {
              const score = r.finalScores?.overall;
              let pathname: string;
              try {
                pathname = new URL(r.url).pathname;
              } catch {
                pathname = r.url;
              }
              let domain: string;
              try {
                domain = new URL(r.url).hostname;
              } catch {
                domain = r.url;
              }

              return (
                <Link
                  key={r.id}
                  href={`/report/${r.id}`}
                  className="flex items-center justify-between px-4 py-3 hover:bg-gray-50 transition-colors block"
                >
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-medium text-gray-800 truncate">{domain}</div>
                    <div className="text-xs text-gray-500 truncate">{pathname}</div>
                  </div>
                  <div className="flex items-center gap-3 ml-3">
                    {r.status === 'complete' && score != null ? (
                      <span
                        className={`text-sm font-semibold ${
                          score >= 70
                            ? 'text-green-600'
                            : score >= 40
                              ? 'text-amber-600'
                              : 'text-red-600'
                        }`}
                      >
                        {Math.round(score)}
                      </span>
                    ) : (
                      <span className="text-xs text-gray-400">{r.status}</span>
                    )}
                    <span className="text-xs text-gray-400">
                      {new Date(r.createdAt).toLocaleDateString()}
                    </span>
                  </div>
                </Link>
              );
            })}
          </div>
        </div>
      )}

      {/* Row 4: Quick scan input */}
      <div className="border border-gray-200 rounded-xl p-5">
        <h2 className="text-base font-semibold mb-3">Quick scan</h2>
        <form onSubmit={handleQuickScan} className="flex gap-2">
          <input
            type="text"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder="https://example.com/page"
            className="flex-1 text-sm border border-gray-300 rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent"
            disabled={scanning}
          />
          <button
            type="submit"
            disabled={scanning || !url.trim()}
            className="px-4 py-2 text-sm bg-blue-600 text-white rounded-lg hover:bg-blue-700 disabled:opacity-50 transition-colors"
          >
            {scanning ? 'Analyzing…' : 'Analyze'}
          </button>
        </form>
      </div>
    </div>
  );
}
