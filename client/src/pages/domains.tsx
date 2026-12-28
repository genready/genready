import { useId, useState } from 'react';
import { Link } from 'wouter';
import { AppPage } from '@/components/app-page';
import { LoadError } from '@/components/load-error';
import { ScoreBadge } from '@/components/score-badge';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { useDomainsList } from '../hooks/use-domains';
import { DomainVerificationModal } from '../components/domain-verification-modal';
import { useAddSite } from '@/hooks/use-add-site';
import { SCANS_PATH, sitePath } from '@/lib/app-paths';
import { WordPressBadge, WordPressSubtitle } from '../components/wordpress-site-label';
import { ConnectionsPanel } from '../components/search-console/connections-panel';
import { CloudflareConnections } from '../components/ai-bots/cloudflare-connections';
import { PausedSitesBanner } from '../components/paused-sites-banner';
import type { Domain } from '../lib/api-domains';
import { CloudOnly } from '@/components/cloud-only';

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
  const { data, isLoading, isError, refetch } = useDomainsList();
  const { addSite, dialogs } = useAddSite();
  const [verifyDomain, setVerifyDomain] = useState<Domain | null>(null);
  const [clientFilter, setClientFilter] = useState(ALL);

  const domains = data?.domains ?? [];
  const clients = clientsOf(domains);
  // A client that left the list (deleted, or no site of it left) must not leave the list empty.
  const filter =
    clientFilter === ALL || clientFilter === NONE || clients.some((c) => c.id === clientFilter)
      ? clientFilter
      : ALL;
  const shown = domains.filter((d) => matchesClient(d, filter));

  return (
    <AppPage
      title="Sites"
      action={domains.length > 0 && <Button onClick={addSite}>Add a site</Button>}
    >
      {isLoading && (
        <p role="status" className="text-slate-600">
          Loading...
        </p>
      )}
      {isError && !data && (
        <LoadError onRetry={() => void refetch()}>We could not load your sites.</LoadError>
      )}
      {data && domains.length === 0 && <NoSites onAddSite={addSite} />}

      <PausedSitesBanner sites={domains} />
      {clients.length > 0 && (
        <ClientFilter clients={clients} value={filter} onChange={setClientFilter} />
      )}
      {shown.length > 0 && (
        <ul className="divide-y divide-slate-100 overflow-hidden rounded-xl border border-slate-200 bg-white">
          {shown.map((site) => (
            <SiteRow
              key={site.id}
              site={site}
              withClient={clients.length > 0}
              onVerify={() => setVerifyDomain(site)}
            />
          ))}
        </ul>
      )}

      {data && (
        <>
          <ConnectionsPanel />
          <CloudflareConnections sites={domains} />
        </>
      )}

      {dialogs}
      {verifyDomain && (
        <DomainVerificationModal
          domain={verifyDomain}
          open={true}
          onClose={() => setVerifyDomain(null)}
        />
      )}
    </AppPage>
  );
}

function NoSites({ onAddSite }: { onAddSite: () => void }) {
  return (
    <div className="rounded-xl border border-dashed border-slate-300 bg-white px-4 py-10 text-center">
      <p className="text-lg font-semibold text-slate-900">You have no sites yet</p>
      <p className="mx-auto mt-1 max-w-md text-slate-600">
        Add your site to see the problems that repeat on many pages, and to follow its score.{' '}
        <CloudOnly>The scan of a whole site is part of the paid plans.</CloudOnly>
      </p>
      <div className="mt-5 flex flex-wrap justify-center gap-3">
        <Button className="h-11 md:h-10" onClick={onAddSite}>
          Add a site
        </Button>
        <Button asChild variant="outline" className="h-11 md:h-10">
          <Link href={SCANS_PATH}>Scan one page</Link>
        </Button>
      </div>
    </div>
  );
}

interface ClientFilterProps {
  clients: { id: string; name: string }[];
  value: string;
  onChange: (value: string) => void;
}

function ClientFilter({ clients, value, onChange }: ClientFilterProps) {
  const id = useId();
  return (
    <div className="mb-4 flex items-center gap-2">
      <label htmlFor={id} className="text-sm font-medium text-slate-700">
        Client
      </label>
      <select
        id={id}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="h-11 min-w-0 rounded-lg border border-slate-300 bg-white px-3 text-sm md:h-10"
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
  );
}

function StatusBadge({ status }: { status: Domain['verificationStatus'] }) {
  if (status === 'verified') {
    return (
      <Badge variant="outline" className="border-emerald-200 bg-emerald-50 text-emerald-800">
        Verified
      </Badge>
    );
  }
  return (
    <Badge variant="outline" className="bg-white text-slate-600">
      {status === 'failed' ? 'Verification failed' : 'Not verified'}
    </Badge>
  );
}

interface SiteRowProps {
  site: Domain;
  /** The account has clients, so a site without one says so. */
  withClient: boolean;
  onVerify: () => void;
}

/** The whole row opens the site. The client and "Verify" lie above that link. */
function SiteRow({ site, withClient, onVerify }: SiteRowProps) {
  const { id, hostname, client, connectedVia, pluginVersion, lastSeenAt } = site;
  return (
    <li
      data-testid="domain-row"
      className="relative flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3 transition-colors focus-within:bg-slate-50 hover:bg-slate-50"
    >
      <ScoreBadge value={site.latestScore} className="min-w-10 py-1 text-sm" />
      <div className="min-w-0 flex-1 basis-52">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <Link
            href={sitePath(id)}
            data-button=""
            className="min-w-0 break-words font-semibold text-slate-900 after:absolute after:inset-0 after:content-[''] focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-inset focus-visible:after:ring-ring"
          >
            {hostname}
          </Link>{' '}
          <StatusBadge status={site.verificationStatus} />
          {site.pausedAt && (
            <Badge
              variant="outline"
              className="border-amber-200 bg-amber-50 text-amber-800"
              data-testid="badge-paused"
            >
              Paused
            </Badge>
          )}
          <WordPressBadge connectedVia={connectedVia} />
        </div>
        <WordPressSubtitle
          connectedVia={connectedVia}
          pluginVersion={pluginVersion}
          lastSeenAt={lastSeenAt}
        />
      </div>
      {withClient && (
        <span className="text-sm text-slate-600" data-testid="domain-client">
          {client ? (
            <Link
              href={`/clients#client-${client.id}`}
              className="relative z-10 inline-flex min-h-11 items-center md:min-h-0"
            >
              {client.name}
            </Link>
          ) : (
            'No client'
          )}
        </span>
      )}
      {site.verificationStatus !== 'verified' && (
        <Button
          variant="outline"
          size="sm"
          className="relative z-10 h-11 bg-white md:h-9"
          aria-label={`Verify ${hostname}`}
          onClick={onVerify}
        >
          Verify
        </Button>
      )}
    </li>
  );
}
