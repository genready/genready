import { useState } from 'react';
import { Link, useLocation } from 'wouter';
import { useDomainsList } from '../hooks/use-domains';
import { AddDomainModal } from '../components/add-domain-modal';
import { DomainVerificationModal } from '../components/domain-verification-modal';
import { DomainUpgradePrompt } from '../components/domain-upgrade-prompt';
import { activeSiteCount, canAddSite } from '@/lib/add-domain-errors';
import { useAuth } from '@/hooks/use-auth';
import { useUsage } from '@/hooks/use-usage';
import { WordPressBadge, WordPressSubtitle } from '../components/wordpress-site-label';
import { ConnectionsPanel } from '../components/search-console/connections-panel';
import { PausedSitesBanner } from '../components/paused-sites-banner';
import type { Domain } from '../lib/api-domains';

export default function DomainsPage() {
  const { data, isLoading } = useDomainsList();
  const { data: usage } = useUsage();
  const { user } = useAuth();
  const [, navigate] = useLocation();
  const [addOpen, setAddOpen] = useState(false);
  const [upgradePromptOpen, setUpgradePromptOpen] = useState(false);
  const [verifyDomain, setVerifyDomain] = useState<Domain | null>(null);

  // A paused site holds no place, and an Agency trial counts at most 10 sites: as on the server.
  const canAddDomain = canAddSite(usage?.plan, activeSiteCount(data?.domains), {
    trialEndsAt: user?.trialEndsAt,
  });

  function handleAddClick() {
    if (!canAddDomain) {
      setUpgradePromptOpen(true);
      return;
    }
    setAddOpen(true);
  }

  function handleAdded(domainId: string, siteAnalysisId: string | null) {
    setAddOpen(false);
    if (siteAnalysisId) {
      navigate(`/domains/${domainId}/analyze?sa=${siteAnalysisId}`);
    } else {
      navigate(`/domains/${domainId}`);
    }
  }

  if (isLoading) {
    return <div className="max-w-4xl mx-auto p-6 text-gray-500">Loading...</div>;
  }

  const domains = data?.domains ?? [];

  return (
    <div className="max-w-4xl mx-auto p-6">
      <div className="flex justify-between items-center mb-6">
        <h1 className="text-2xl font-semibold">Your sites</h1>
        <button
          className="px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700"
          onClick={handleAddClick}
        >
          Analyze a full site
        </button>
      </div>

      {domains.length === 0 && (
        <div className="border border-dashed border-gray-300 rounded-xl p-8 text-center text-gray-500">
          No sites yet. Add one to verify it. Paid plans can also run a full site analysis.
        </div>
      )}

      <PausedSitesBanner sites={domains} />

      <div className="grid gap-3">
        {domains.map((d) => (
          <div
            key={d.id}
            data-testid="domain-row"
            className="border border-gray-200 rounded-xl p-4 flex justify-between items-center hover:border-gray-300 transition-colors"
          >
            <div>
              <Link href={`/domains/${d.id}`} className="font-medium text-blue-700 hover:underline">
                {d.hostname}
              </Link>
              <WordPressBadge connectedVia={d.connectedVia} />
              {d.pausedAt && (
                <span
                  className="ml-2 rounded bg-amber-100 px-1.5 py-0.5 text-xs font-medium text-amber-800"
                  data-testid="badge-paused"
                >
                  Paused
                </span>
              )}
              <div className="text-sm text-gray-500 mt-0.5">
                {d.verificationStatus === 'verified'
                  ? 'Verified'
                  : d.verificationStatus === 'failed'
                    ? 'Verification failed'
                    : 'Not verified'}
              </div>
              <WordPressSubtitle
                connectedVia={d.connectedVia}
                pluginVersion={d.pluginVersion}
                lastSeenAt={d.lastSeenAt}
              />
            </div>
            {d.verificationStatus !== 'verified' && (
              <button
                className="px-3 py-1.5 text-sm border border-gray-300 rounded-lg hover:border-gray-400"
                onClick={() => setVerifyDomain(d)}
              >
                Verify
              </button>
            )}
          </div>
        ))}
      </div>

      <ConnectionsPanel />

      <AddDomainModal open={addOpen} onClose={() => setAddOpen(false)} onAdded={handleAdded} />
      <DomainUpgradePrompt
        open={upgradePromptOpen}
        onOpenChange={setUpgradePromptOpen}
        plan={usage?.plan}
        trialEndsAt={user?.trialEndsAt}
      />
      {verifyDomain && (
        <DomainVerificationModal
          domain={verifyDomain}
          open={true}
          onClose={() => setVerifyDomain(null)}
        />
      )}
    </div>
  );
}
