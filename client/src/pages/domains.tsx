import { useId, useState } from 'react';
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
import { CloudflareConnections } from '../components/ai-bots/cloudflare-connections';
import { PausedSitesBanner } from '../components/paused-sites-banner';
import type { Domain } from '../lib/api-domains';
import { CloudOnly } from '@/components/cloud-only';
import { selfHost } from '@/lib/self-host';

const ALL = 'all';
const NONE = 'none';

/** The clients of the sites in the list, by name. A site with no client is not here. */
function clientsOf(domains: Domain[]): { id: string; name: string }[] {
  const byId = new Map<string, string>();
  for (const d of domains) if (d.client) byId.set(d.client.id, d.client.name);
  return [...byId].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name));
}

function matchesClient(d: Domain, filter: string): boolean {
  if (filter === ALL) return true;
  if (filter === NONE) return !d.client;
  return d.client?.id === filter;
}

export default function DomainsPage() {
  const { data, isLoading } = useDomainsList();
  const { data: usage } = useUsage();
  const { user } = useAuth();
  const [, navigate] = useLocation();
  const [addOpen, setAddOpen] = useState(false);
  const [upgradePromptOpen, setUpgradePromptOpen] = useState(false);
  const [verifyDomain, setVerifyDomain] = useState<Domain | null>(null);
  const [clientFilter, setClientFilter] = useState(ALL);
  const filterId = useId();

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
  const clients = clientsOf(domains);
  // A client that left the list (deleted, or no site of it left) must not leave the list empty.
  const filter =
    clientFilter === ALL || clientFilter === NONE || clients.some((c) => c.id === clientFilter)
      ? clientFilter
      : ALL;
  const shown = domains.filter((d) => matchesClient(d, filter));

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
          {selfHost()
            ? 'No sites yet. Add one to analyze all its pages.'
            : 'No sites yet. Add one to verify it.'}{' '}
          <CloudOnly>Paid plans can also run a full site analysis.</CloudOnly>
        </div>
      )}

      <PausedSitesBanner sites={domains} />

      {clients.length > 0 && (
        <div className="mb-4 flex items-center gap-2">
          <label htmlFor={filterId} className="text-sm font-medium text-gray-700">
            Client
          </label>
          <select
            id={filterId}
            value={filter}
            onChange={(e) => setClientFilter(e.target.value)}
            className="rounded-lg border border-gray-300 bg-white px-3 py-1.5 text-sm"
          >
            <option value={ALL}>All</option>
            {clients.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
            <option value={NONE}>No client</option>
          </select>
        </div>
      )}

      <div className="grid gap-3">
        {shown.map((d) => (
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
            <div className="flex items-center gap-4">
              {clients.length > 0 && (
                <span
                  className={`text-sm ${d.client ? 'font-medium text-gray-800' : 'text-gray-400'}`}
                  data-testid="domain-client"
                >
                  {d.client ? (
                    <Link
                      // `~/` escapes the /dashboard nest base: Clients is a top-level page.
                      href={`~/clients#client-${d.client.id}`}
                      className="hover:underline focus-visible:underline focus-visible:outline-none underline-offset-2"
                    >
                      {d.client.name}
                    </Link>
                  ) : (
                    'No client'
                  )}
                </span>
              )}
              {d.verificationStatus !== 'verified' && (
                <button
                  className="px-3 py-1.5 text-sm border border-gray-300 rounded-lg hover:border-gray-400"
                  onClick={() => setVerifyDomain(d)}
                >
                  Verify
                </button>
              )}
            </div>
          </div>
        ))}
      </div>

      <ConnectionsPanel />
      <CloudflareConnections sites={domains} />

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
