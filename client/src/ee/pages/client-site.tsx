import { useState, type ReactNode } from 'react';
import { Link, useRoute } from 'wouter';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { ArrowLeft } from 'lucide-react';
import { tabOf, type GapKind } from '@shared/aiGaps';
import type { GapPlace } from '@shared/aiGapTypes';
import type { OverviewRange } from '@shared/aiVisibilityTypes';
import { CLIENT_REPORT_DAYS } from '@shared/ee/agency';
import { ApiError } from '@/lib/queryClient';
import { COPY, headline } from '@/lib/ai-visibility';
import { formatDay, plural } from '@/lib/search-console';
import { GAP_PANEL_ID, GapTabs, TAB_ORDER, gapTabId } from '@/components/ai-visibility/gap-list';
import { GapCard } from '@/components/ai-visibility/gap-card';
import { YourBriefs } from '@/components/ai-visibility/your-briefs';
import { VisibilityChartView } from '@/components/ai-visibility/visibility-chart';
import type { BriefPlace } from '@/components/ai-visibility/brief-dialog';
import { LoadError } from '@/components/ai-visibility/ui';
import { ClientFrame } from '../components/client-shell';
import { ClientPlanDialog } from '../components/client-plan-dialog';
import {
  messageOf,
  portalApi,
  portalSiteKey,
  portalVisibilityKey,
  type PortalGaps,
  type PortalSiteView,
} from '../lib/api-clients';

const NOT_SHARED = 'This site is no longer shared with you.';

function BackLink() {
  return (
    <Link
      href="/client"
      className="inline-flex items-center gap-1.5 rounded text-sm font-medium text-slate-700 underline decoration-[var(--portal-accent)] decoration-2 underline-offset-4 hover:text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-900 focus-visible:ring-offset-2"
    >
      <ArrowLeft className="h-4 w-4" aria-hidden />
      All sites
    </Link>
  );
}

/** One part of the page: the title and a line on the left, the content on the right. */
function Section({
  id,
  title,
  note,
  children,
}: {
  id: string;
  title: string;
  note?: string;
  children: ReactNode;
}) {
  return (
    <section
      aria-labelledby={id}
      className="grid gap-x-10 gap-y-5 border-t border-slate-200 py-10 md:grid-cols-[13rem_minmax(0,1fr)]"
    >
      <div>
        <h2 id={id} className="text-xl font-semibold tracking-tight">
          {title}
        </h2>
        {note && <p className="mt-2 max-w-prose text-sm text-slate-600">{note}</p>}
      </div>
      <div className="min-w-0">{children}</div>
    </section>
  );
}

function Stat({ label, value, children }: { label: string; value: string; children?: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="min-h-10 text-sm text-slate-600">{label}</dt>
      <dd className="m-0 mt-1">
        <span className="text-4xl font-semibold leading-none tabular-nums tracking-tight">
          {value}
        </span>
        {children}
      </dd>
    </div>
  );
}

function Overview({ view }: { view: PortalSiteView }) {
  const { score } = view.site;
  const { open, verifiedInPeriod, regressions } = view.findings;
  return (
    <>
      <dl className="grid grid-cols-2 gap-x-6 gap-y-8 lg:grid-cols-4">
        <Stat
          label="AI readiness score"
          value={score === null ? 'None yet' : String(Math.round(score))}
        >
          {score !== null && (
            <div
              className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-slate-100"
              aria-hidden
            >
              <div
                className="h-full rounded-full bg-[var(--portal-accent)]"
                style={{ width: `${Math.min(100, Math.max(0, score))}%` }}
              />
            </div>
          )}
        </Stat>
        <Stat label="Open findings" value={String(open)} />
        <Stat
          label={`Fixed in the last ${CLIENT_REPORT_DAYS} days`}
          value={String(verifiedInPeriod)}
        />
        <Stat label="Open regressions" value={String(regressions.length)} />
      </dl>
      {regressions.length > 0 && (
        <ul className="mt-8 list-none space-y-2 border-t border-slate-200 p-0 pt-5 text-sm">
          {regressions.map((r) => (
            <li key={r.findingId} className="flex flex-wrap justify-between gap-x-4 gap-y-1">
              <span className="min-w-0 break-words font-medium text-slate-900">{r.label}</span>
              <span className="text-slate-600">
                Back since {formatDay(r.regressedAt.slice(0, 10))}
              </span>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

function Visibility({ domainId }: { domainId: string }) {
  const [range, setRange] = useState<OverviewRange>('12w');
  const { data, error, isPlaceholderData, refetch } = useQuery({
    queryKey: portalVisibilityKey(domainId, range),
    queryFn: () => portalApi.visibility(domainId, range),
    staleTime: 5 * 60 * 1000,
    retry: false,
    placeholderData: keepPreviousData,
  });

  if (data && (data.state === 'not_set_up' || data.latestWeek === null)) {
    return <p className="text-slate-600">No AI answers are measured for this site yet.</p>;
  }
  return (
    <div className="space-y-6">
      {data?.latestWeek && (
        <p className="text-2xl font-semibold tracking-tight">{headline(data.latestWeek)}</p>
      )}
      <VisibilityChartView
        data={data}
        range={range}
        onRange={setRange}
        isPlaceholderData={isPlaceholderData}
        error={error}
        onRetry={() => void refetch()}
      />
      {data && data.topSources.length > 0 && (
        <div>
          <h3 className="text-sm font-semibold text-slate-900">Sites that AI cites most</h3>
          <ul className="mt-2 list-none space-y-1 p-0 text-sm text-slate-600">
            {data.topSources.map((s) => (
              <li key={s.host} className="flex justify-between gap-4">
                <span className="min-w-0 break-all">{s.host}</span>
                <span className="tabular-nums">{plural(s.count, 'answer', 'answers')}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

interface OpenPlan {
  place: BriefPlace;
  briefId: string;
}

/** The places of the week, read-only: a plan opens, and nothing makes one. */
function Gaps({ domainId, gaps }: { domainId: string; gaps: PortalGaps }) {
  const [open, setOpen] = useState<OpenPlan | null>(null);
  const [chosen, setChosen] = useState<GapKind | null>(null);
  const { places, briefs } = gaps;
  const selected =
    chosen ?? TAB_ORDER.find((kind) => places.some((p) => tabOf(p.kind) === kind)) ?? TAB_ORDER[0];
  const shown: GapPlace[] = places.filter((place) => tabOf(place.kind) === selected);

  return (
    <>
      {places.length === 0 ? (
        <p className="text-slate-600">{COPY.gapsEmpty}</p>
      ) : (
        <>
          <GapTabs places={places} selected={selected} onSelect={setChosen} />
          <div
            role="tabpanel"
            id={GAP_PANEL_ID}
            aria-labelledby={gapTabId(selected)}
            className="mt-3"
          >
            <p className="text-sm text-slate-600">
              {shown.length === 0 ? COPY.kindEmpty : COPY.kindIntro[selected]}
            </p>
            {shown.length > 0 && (
              <ol role="list" className="mt-3 list-none space-y-3 p-0">
                {shown.map((place, index) => (
                  <GapCard
                    key={place.placeKey}
                    place={place}
                    num={index + 1}
                    blockedBy={null}
                    writing={false}
                    readOnly
                    onMake={() => undefined}
                    onOpen={() => place.brief && setOpen({ place, briefId: place.brief.id })}
                  />
                ))}
              </ol>
            )}
          </div>
        </>
      )}
      <YourBriefs
        briefs={briefs}
        onOpen={(brief) => setOpen({ place: brief, briefId: brief.id })}
      />
      {open && (
        <ClientPlanDialog
          domainId={domainId}
          place={open.place}
          briefId={open.briefId}
          onClose={() => setOpen(null)}
        />
      )}
    </>
  );
}

function Unavailable({ error, onRetry }: { error: unknown; onRetry: () => void }) {
  if (error instanceof ApiError && error.status === 404) {
    return (
      <div className="space-y-5">
        <BackLink />
        <h1 className="text-3xl font-semibold tracking-tight">{NOT_SHARED}</h1>
        <p className="text-slate-600">
          The agency may have paused or removed it. Go back to the list to see your sites.
        </p>
      </div>
    );
  }
  if (error instanceof ApiError && error.body.code === 'CLIENT_ACCESS_OFF') {
    return (
      <div className="space-y-5">
        <h1 className="text-3xl font-semibold tracking-tight">The portal is off</h1>
        <p className="text-slate-600">{messageOf(error, '')}</p>
      </div>
    );
  }
  return (
    <div className="space-y-5">
      <BackLink />
      <p className="text-slate-600" role="alert">
        {messageOf(error, 'We could not load this site.')}
      </p>
      <LoadError onRetry={onRetry} />
    </div>
  );
}

export function ClientSiteContent({ domainId }: { domainId: string }) {
  const { data, error, isLoading, refetch } = useQuery({
    queryKey: portalSiteKey(domainId),
    queryFn: () => portalApi.site(domainId),
    staleTime: 60_000,
    retry: false,
  });

  if (isLoading) return <p className="text-slate-500">Loading the report...</p>;
  if (error || !data) return <Unavailable error={error} onRetry={() => void refetch()} />;

  const { site } = data;
  return (
    <>
      <BackLink />
      <h1 className="mt-5 max-w-3xl break-words text-4xl font-semibold leading-tight tracking-tight sm:text-5xl">
        {site.displayName}
      </h1>
      {site.displayName !== site.hostname && (
        <p className="mt-2 break-all text-slate-500">{site.hostname}</p>
      )}
      <div className="mt-10">
        <Section id="portal-overview" title="Overview">
          <Overview view={data} />
        </Section>
        <Section
          id="portal-visibility"
          title="AI visibility"
          note="How often AI answers name your brand."
        >
          <Visibility domainId={domainId} />
        </Section>
        <Section id="aiv-gaps-heading" title={COPY.gapsTitle} note={COPY.gapsIntro}>
          <Gaps domainId={domainId} gaps={data.gaps} />
        </Section>
      </div>
    </>
  );
}

export default function ClientSitePage() {
  const [match, params] = useRoute('/client/sites/:domainId');
  return (
    <ClientFrame>
      {match && params ? <ClientSiteContent domainId={params.domainId} /> : null}
    </ClientFrame>
  );
}
