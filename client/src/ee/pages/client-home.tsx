import { Link } from 'wouter';
import { useQuery } from '@tanstack/react-query';
import { ChevronRight } from 'lucide-react';
import { CLIENT_REPORT_DAYS } from '@shared/ee/agency';
import { formatPct } from '@/lib/ai-visibility';
import { ClientReportButton } from '../components/client-report-button';
import { ClientFrame } from '../components/client-shell';
import { PORTAL_KEY, PORTAL_REPORT_PATH, portalApi, type PortalSite } from '../lib/api-clients';

/** The score as a number and a bar in the accent of the agency. The bar adds nothing a reader needs. */
function ScoreMeter({ score }: { score: number | null }) {
  if (score === null) return <p className="text-sm text-slate-500">No score yet</p>;
  const width = Math.min(100, Math.max(0, score));
  return (
    <div className="w-full">
      <p className="text-3xl font-semibold leading-none tabular-nums tracking-tight">
        {Math.round(score)}
        <span className="ml-1 text-sm font-normal text-slate-500">of 100</span>
      </p>
      <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-slate-100" aria-hidden>
        <div
          className="h-full rounded-full bg-[var(--portal-accent)]"
          style={{ width: `${width}%` }}
        />
      </div>
    </div>
  );
}

function SiteRow({ site }: { site: PortalSite }) {
  return (
    <li>
      <Link
        href={`/client/sites/${site.domainId}`}
        className="group grid items-center text-slate-900 gap-x-8 gap-y-4 border-b border-slate-200 py-6 transition-colors hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-900 focus-visible:ring-offset-2 sm:grid-cols-[minmax(0,1fr)_11rem_8rem_9rem_1.5rem]"
        data-testid="portal-site-row"
      >
        <div className="min-w-0">
          <p className="break-words text-xl font-semibold tracking-tight">{site.displayName}</p>
          {site.displayName !== site.hostname && (
            <p className="mt-0.5 break-all text-sm text-slate-500">{site.hostname}</p>
          )}
        </div>
        <div>
          <p className="mb-1.5 text-sm text-slate-500">AI readiness score</p>
          <ScoreMeter score={site.score} />
        </div>
        <div>
          <p className="mb-1.5 text-sm text-slate-500">Named by AI</p>
          <p className="text-3xl font-semibold leading-none tabular-nums tracking-tight">
            {site.visibilityPct === null ? (
              <span className="text-base font-normal text-slate-500">No data yet</span>
            ) : (
              formatPct(site.visibilityPct)
            )}
          </p>
        </div>
        <div>
          <p className="mb-1.5 text-sm text-slate-500">Open issues</p>
          <p className="text-3xl font-semibold leading-none tabular-nums tracking-tight">
            {site.open}
          </p>
          <p className="mt-1.5 text-sm text-slate-600">
            {site.fixedInPeriod} fixed in {CLIENT_REPORT_DAYS} days
          </p>
        </div>
        <ChevronRight
          className="hidden h-5 w-5 text-slate-400 transition-transform group-hover:translate-x-0.5 sm:block"
          aria-hidden
        />
      </Link>
    </li>
  );
}

export function ClientHomeContent() {
  const { data } = useQuery({
    queryKey: PORTAL_KEY,
    queryFn: portalApi.home,
    retry: false,
    staleTime: 60_000,
  });
  if (!data) return null;
  const { header, sites } = data;
  // An agency with no brand name sends an empty label.
  const agencyLabel = header.agency.label || 'your agency';

  return (
    <>
      <h1 className="max-w-3xl break-words text-4xl font-semibold leading-tight tracking-tight sm:text-5xl">
        {header.clientName || 'Your sites'}
      </h1>
      <p className="mt-3 max-w-prose text-slate-600">
        The sites that {agencyLabel} checks for you, and how AI search sees them.
      </p>
      {sites.length > 0 && (
        <ClientReportButton path={PORTAL_REPORT_PATH} label="Download report" className="mt-5" />
      )}
      {sites.length === 0 ? (
        <p className="mt-12 border-t border-slate-200 pt-6 text-slate-600">
          No site is shared with you yet. Ask {agencyLabel} to add one.
        </p>
      ) : (
        <ul className="mt-10 list-none border-t border-slate-200 p-0" aria-label="Your sites">
          {sites.map((site) => (
            <SiteRow key={site.domainId} site={site} />
          ))}
        </ul>
      )}
    </>
  );
}

export default function ClientHomePage() {
  return (
    <ClientFrame>
      <ClientHomeContent />
    </ClientFrame>
  );
}
