import type { JSX, ReactNode } from 'react';
import { CHANNELS, ORIGINS } from '@shared/accountOrigins';
import { MIN_FOR_PERCENT } from '@shared/analyticsEvents';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { dayText, type Period } from '@/lib/analytics-period';
import { BarList } from './bar-list';
import { ColumnChart } from './column-chart';
import { CHANNEL_SERIES, ORIGIN_SERIES } from './origin-series';
import { RecentReportsCard } from './recent-reports-card';
import { TopDomainsCard } from './top-domains-card';
import { TrafficSwitch, type WhoChoice } from './traffic-switch';
import { useOverview, type Change, type Overview } from './use-overview';

interface TileProps {
  label: string;
  value: ReactNode;
  notes?: (string | false | null)[];
}

function Tile({ label, value, notes = [] }: TileProps) {
  return (
    <Card>
      <CardHeader className="pb-3">
        <CardDescription>{label}</CardDescription>
        <CardTitle className="text-3xl">{value}</CardTitle>
      </CardHeader>
      <CardContent className="text-sm text-slate-500">
        {notes.filter(Boolean).map((note) => (
          <p key={String(note)}>{note}</p>
        ))}
      </CardContent>
    </Card>
  );
}

const beforeText = ({ before }: Change) => before !== null && `Period before: ${before}`;

function successText({ complete, failed }: Overview['finished']): string {
  const all = complete + failed;
  if (all === 0) return '-';
  return all < MIN_FOR_PERCENT
    ? `${complete} of ${all}`
    : `${((complete / all) * 100).toFixed(1)}%`;
}

function Tiles({ overview }: { overview: Overview }) {
  const { accounts, scans, active, finished, totalAccounts, totalScans, from, activeFrom } =
    overview;
  return (
    <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-4">
      <Tile
        label="New accounts"
        value={accounts.now}
        notes={[beforeText(accounts), `All time: ${totalAccounts}`]}
      />
      <Tile
        label="Page scans"
        value={scans.now}
        notes={[beforeText(scans), `All time: ${totalScans}`]}
      />
      <Tile
        label="Active accounts"
        value={active.now}
        notes={[
          beforeText(active),
          from < activeFrom && `The use of the website counts from ${dayText(activeFrom)} on.`,
        ]}
      />
      <Tile
        label="Scans that succeeded"
        value={successText(finished)}
        notes={[`${finished.failed} failed`]}
      />
    </div>
  );
}

interface PartProps {
  title: string;
  text?: string;
  children: ReactNode;
}

/** The last one of an odd number has the whole row. */
const Part = ({ title, text, children }: PartProps) => (
  <Card className="xl:last:odd:col-span-2">
    <CardHeader>
      <CardTitle>{title}</CardTitle>
      {text && <CardDescription>{text}</CardDescription>}
    </CardHeader>
    <CardContent>{children}</CardContent>
  </Card>
);

/** `hasOrigins` is false when all accounts started at the same place. */
function Charts({ overview, hasOrigins }: { overview: Overview; hasOrigins: boolean }) {
  const { accountColumns, scanColumns, bucket, origins, channels, scanChannels } = overview;
  const scanned = CHANNEL_SERIES.filter(
    ({ id }) => scanChannels[id as keyof typeof scanChannels] > 0,
  );
  const started = ORIGIN_SERIES.filter(({ id }) => origins[id as keyof typeof origins] > 0);
  return (
    <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
      <Part title="New accounts">
        {started.length > 0 ? (
          <ColumnChart
            title="New accounts"
            rows={accountColumns}
            series={started}
            bucket={bucket}
          />
        ) : (
          <p className="text-sm text-slate-500">Nobody signed up in this period.</p>
        )}
      </Part>
      <Part title="Page scans">
        {scanned.length > 0 ? (
          <ColumnChart title="Page scans" rows={scanColumns} series={scanned} bucket={bucket} />
        ) : (
          <p className="text-sm text-slate-500">No scan in this period.</p>
        )}
      </Part>
      {hasOrigins && (
        <Part
          title="Where new accounts started"
          text="Claude: our plugin or the connector. Both connect in the same way, so GenReady cannot tell them apart. An account that connects an agent more than 10 minutes after the sign-up counts as Website."
        >
          <BarList
            label="Where new accounts started"
            rows={ORIGINS.map(({ id, label }) => ({ id, label, value: origins[id] }))}
          />
        </Part>
      )}
      <Part
        title="Where scans were started"
        text="AI agent: a scan that Claude or another agent started. An account that started with Claude can also scan on the website."
      >
        <BarList
          label="Where scans were started"
          rows={CHANNELS.map(({ id, label }) => ({ id, label, value: scanChannels[id] }))}
        />
      </Part>
      <Part
        title="Where active accounts work"
        text="An account that uses two of them counts in both."
      >
        <BarList
          label="Where active accounts work"
          rows={CHANNELS.map(({ id, label }) => ({ id, label, value: channels[id] }))}
        />
      </Part>
    </div>
  );
}

/** How many accounts and scans there are, where the accounts come from, and the last scans. */
export function AccountsAndScans({
  who,
  onWhoChange,
  period,
}: WhoChoice & { period: Period }): JSX.Element {
  const { data: overview, isLoading, isError } = useOverview(who, period);
  return (
    <>
      <TrafficSwitch who={who} onChange={onWhoChange} />
      {isLoading && <p className="text-sm text-slate-500">Loading…</p>}
      {isError && <p className="text-sm text-red-600">Could not load the numbers.</p>}
      {overview && (
        <>
          <Tiles overview={overview} />
          <Charts overview={overview} hasOrigins={!new URLSearchParams(period).has('origin')} />
          <TopDomainsCard domains={overview.topDomains} />
        </>
      )}
      <RecentReportsCard who={who} period={period} />
    </>
  );
}
