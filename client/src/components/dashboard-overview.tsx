import { useState } from 'react';
import { Link, useLocation } from 'wouter';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { apiRequest } from '@/lib/queryClient';
import { useUsage } from '@/hooks/use-usage';
import { useDomainsList } from '@/hooks/use-domains';
import { analyzeUrl } from '@/lib/api';
import { UrlInputForm } from '@/components/url-input-form';
import { AddDomainModal } from '@/components/add-domain-modal';
import { DomainUpgradePrompt } from '@/components/domain-upgrade-prompt';
import { WordPressBadge, WordPressSubtitle } from '@/components/wordpress-site-label';
import { getDomainLimits, getPlanLabel } from '@shared/plans';

interface RecentReport {
  id: string;
  url: string;
  status: string;
  finalScores: { overall?: number } | null;
  createdAt: string;
}

function displayPath(rawUrl: string): string | null {
  try {
    const u = new URL(rawUrl);
    const path = u.pathname + u.search;
    if (!path || path === '/') return null;
    return path;
  } catch {
    return null;
  }
}

function displayDomain(rawUrl: string): string {
  try {
    return new URL(rawUrl).hostname.replace(/^www\./, '');
  } catch {
    return rawUrl;
  }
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

  const [scanning, setScanning] = useState(false);
  const [scanError, setScanError] = useState<string | null>(null);
  const [addOpen, setAddOpen] = useState(false);
  const [upgradePromptOpen, setUpgradePromptOpen] = useState(false);
  const [, navigate] = useLocation();
  const queryClient = useQueryClient();

  const domains = domainsData?.domains ?? [];
  const recent = recentData?.reports ?? [];
  const siteLimit = getDomainLimits(usage?.plan ?? 'free').monitoredDomains;
  const canAddDomain = siteLimit === null || (domainsData?.domains?.length ?? 0) < siteLimit;

  function handleAddSiteClick() {
    if (!canAddDomain) {
      setUpgradePromptOpen(true);
      return;
    }
    setAddOpen(true);
  }

  function handleDomainAdded(domainId: string, siteAnalysisId: string | null) {
    setAddOpen(false);
    queryClient.invalidateQueries({ queryKey: ['domains'] });
    if (siteAnalysisId) {
      navigate(`/domains/${domainId}/analyze?sa=${siteAnalysisId}`);
    } else {
      navigate(`/domains/${domainId}`);
    }
  }

  async function handleQuickScan(url: string) {
    setScanning(true);
    setScanError(null);
    try {
      const { jobId } = await analyzeUrl(url);
      queryClient.invalidateQueries({ queryKey: ['/api/my-reports'] });
      navigate(`/report/${jobId}`);
    } catch (err) {
      setScanError((err as Error)?.message ?? 'Failed to start analysis. Please try again.');
      setScanning(false);
    }
  }

  return (
    <div className="max-w-4xl mx-auto p-6 space-y-8">
      {/* Hero: Quick scan */}
      <section className="pt-4">
        <div className="mb-5">
          <h1 className="text-3xl font-bold text-slate-900 tracking-tight">
            Analyze any page for AI readiness
          </h1>
          <p className="text-slate-500 mt-1">
            Paste a URL to get a fresh AI-readiness report, or pick a registered domain for a full
            site-wide analysis.
          </p>
        </div>
        <UrlInputForm
          onSubmit={handleQuickScan}
          isLoading={scanning}
          serverError={scanError}
          onErrorClear={() => setScanError(null)}
          autoFocus
        />
      </section>

      {/* Plan + usage strip */}
      {usage && (
        <section className="border border-slate-200 bg-white rounded-2xl px-5 py-4 flex items-center justify-between shadow-sm">
          <div className="flex items-center gap-3 flex-wrap">
            <span className="text-xs font-semibold uppercase tracking-wide bg-blue-50 text-blue-700 px-2.5 py-1 rounded-full border border-blue-100">
              {getPlanLabel(usage.plan)} plan
            </span>
            <span className="text-sm text-slate-600">
              {usage.dailyCap != null
                ? `${usage.scansToday} / ${usage.dailyCap} scans used today`
                : 'Unlimited scans'}
            </span>
            {usage.fullReportGrants.cap > 0 && (
              <span className="text-sm text-slate-400">
                · {usage.fullReportGrants.usedThisMonth} / {usage.fullReportGrants.cap} free fix
                checklists this month
              </span>
            )}
          </div>
          {usage.dailyCap != null && (
            <Link
              href="~/pricing"
              className="text-sm font-medium text-blue-600 hover:text-blue-700"
            >
              Upgrade →
            </Link>
          )}
        </section>
      )}

      {/* Domains grid */}
      <section>
        <div className="flex items-center justify-between mb-3">
          <h2 className="text-lg font-semibold text-slate-900">Your sites</h2>
          <div className="flex items-center gap-4">
            {domains.length > 0 && (
              <Link href="/domains" className="text-sm text-slate-500 hover:text-slate-700">
                View all
              </Link>
            )}
            <button
              onClick={handleAddSiteClick}
              className="text-sm font-medium px-3 py-1.5 bg-blue-600 text-white rounded-lg hover:bg-blue-700 transition-colors"
            >
              Analyze a full site
            </button>
          </div>
        </div>
        {domains.length > 0 ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {domains.map((d) => (
              <Link
                key={d.id}
                href={`/domains/${d.id}`}
                className="group border border-slate-200 bg-white rounded-2xl p-4 hover:border-blue-300 hover:shadow-md transition-all"
              >
                <div className="flex items-center justify-between mb-2">
                  <div className="text-sm font-semibold text-slate-900 truncate">
                    {d.hostname}
                    <WordPressBadge connectedVia={d.connectedVia} />
                  </div>
                  <span
                    className={`text-[10px] font-medium px-2 py-0.5 rounded-full ${
                      d.verificationStatus === 'verified'
                        ? 'bg-emerald-50 text-emerald-700 border border-emerald-100'
                        : 'bg-slate-50 text-slate-500 border border-slate-200'
                    }`}
                  >
                    {d.verificationStatus === 'verified' ? 'Verified' : 'Unverified'}
                  </span>
                </div>
                <WordPressSubtitle
                  connectedVia={d.connectedVia}
                  pluginVersion={d.pluginVersion}
                  lastSeenAt={d.lastSeenAt}
                />
                <div className="text-xs text-slate-500 group-hover:text-blue-600 transition-colors">
                  Open dashboard →
                </div>
              </Link>
            ))}
          </div>
        ) : (
          <div className="border border-dashed border-slate-300 rounded-2xl p-8 text-center bg-white">
            <div className="text-slate-700 font-medium mb-1">No domains registered</div>
            <div className="text-sm text-slate-500">
              Add your site to verify it. Pro and Agency can also run a full site analysis and get
              an AI readiness score for the entire site.
            </div>
          </div>
        )}
      </section>

      {/* Recent scans */}
      {recent.length > 0 && (
        <section>
          <h2 className="text-lg font-semibold text-slate-900 mb-3">Recent scans</h2>
          <div className="border border-slate-200 bg-white rounded-2xl divide-y divide-slate-100 overflow-hidden shadow-sm">
            {recent.map((r) => {
              const score = r.finalScores?.overall;
              const path = displayPath(r.url);
              const domain = displayDomain(r.url);
              return (
                <Link
                  key={r.id}
                  href={`/report/${r.id}`}
                  className="flex items-center justify-between px-5 py-3 hover:bg-slate-50 transition-colors"
                >
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-medium text-slate-900 truncate">{domain}</div>
                    {path && <div className="text-xs text-slate-500 truncate">{path}</div>}
                  </div>
                  <div className="flex items-center gap-4 ml-4 shrink-0">
                    {r.status === 'complete' && score != null ? (
                      <span
                        className={`text-sm font-semibold px-2 py-0.5 rounded ${
                          score >= 70
                            ? 'bg-emerald-50 text-emerald-700'
                            : score >= 40
                              ? 'bg-amber-50 text-amber-700'
                              : 'bg-red-50 text-red-700'
                        }`}
                      >
                        {Math.round(score)}
                      </span>
                    ) : (
                      <span className="text-xs text-slate-500">{r.status}</span>
                    )}
                    <span className="text-xs text-slate-500 whitespace-nowrap">
                      {new Date(r.createdAt).toLocaleDateString()}
                    </span>
                  </div>
                </Link>
              );
            })}
          </div>
        </section>
      )}

      <AddDomainModal
        open={addOpen}
        onClose={() => setAddOpen(false)}
        onAdded={handleDomainAdded}
      />
      <DomainUpgradePrompt open={upgradePromptOpen} onOpenChange={setUpgradePromptOpen} />
    </div>
  );
}
