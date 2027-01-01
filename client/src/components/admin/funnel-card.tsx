import { Fragment, type ReactNode } from 'react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { CloudOnly } from '@/components/cloud-only';
import { withPeriod, type Period } from '@/lib/analytics-period';
import { NUMBER_CELL } from './count-cell';
import { useNumbers } from './use-numbers';

type Step = 'visitors' | 'scans' | 'reports' | 'gate' | 'signups' | 'paid';
type Counts = Record<Step, number>;

/** The answer of GET /api/admin/analytics/funnel. */
export interface Funnel {
  days: (Counts & { date: string })[];
  totals: Counts;
  /** The first day with a visitor number, or null when each day has one. */
  visitorsSince: string | null;
}

/** One row of GET /api/admin/analytics/sources. */
export interface SourceRow {
  source: string;
  visitors: number;
  scans: number;
  signups: number;
}

const STEPS: { id: Step; label: string }[] = [
  { id: 'visitors', label: 'Visitors' },
  { id: 'scans', label: 'Started a scan' },
  { id: 'reports', label: 'Opened a report' },
  { id: 'gate', label: 'Saw the sign-up prompt' },
  { id: 'signups', label: 'Signed up' },
  { id: 'paid', label: 'Started a paid plan' },
];

/** A self-hosted copy has no paid plans. */
const Shown = ({ step, children }: { step: Step; children: ReactNode }) =>
  step === 'paid' ? <CloudOnly>{children}</CloudOnly> : <Fragment>{children}</Fragment>;

function Bars({ totals }: { totals: Counts }) {
  const max = Math.max(1, ...Object.values(totals));
  return (
    <div className="space-y-3">
      {STEPS.map(({ id, label }) => (
        <Shown key={id} step={id}>
          <div>
            <div className="flex justify-between text-sm">
              <span>{label}</span>
              <span className="tabular-nums">{totals[id]}</span>
            </div>
            <div className="h-2 rounded bg-slate-100" aria-hidden="true">
              <div
                className="h-2 rounded bg-blue-500"
                style={{ width: `${(totals[id] / max) * 100}%` }}
              />
            </div>
          </div>
        </Shown>
      ))}
    </div>
  );
}

function Days({ days, visitorsSince }: Pick<Funnel, 'days' | 'visitorsSince'>) {
  return (
    <details className="text-sm">
      <summary className="cursor-pointer text-slate-600">Each day (UTC)</summary>
      <div className="mt-2 overflow-x-auto">
        <table className="w-full">
          <thead>
            <tr>
              <th className="pr-4 text-left">Day</th>
              {STEPS.map(({ id, label }) => (
                <Shown key={id} step={id}>
                  <th className="pl-4 text-right">{label}</th>
                </Shown>
              ))}
            </tr>
          </thead>
          <tbody>
            {[...days].reverse().map((day) => (
              <tr key={day.date} className="border-t">
                <td className="whitespace-nowrap py-1 pr-4">{day.date}</td>
                {STEPS.map(({ id }) => (
                  <Shown key={id} step={id}>
                    <td className="pl-4 text-right tabular-nums">
                      {id === 'visitors' && visitorsSince && day.date < visitorsSince
                        ? '-'
                        : day[id]}
                    </td>
                  </Shown>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}

/** Where the people come from. `utm:` is the source of a campaign. */
function Sources({ period }: { period: Period }) {
  const { data, isError } = useNumbers<SourceRow[]>(
    withPeriod('/api/admin/analytics/sources', period),
  );
  return (
    <div className="text-sm">
      <h3 className="mb-1 font-semibold">Sources</h3>
      <p className="mb-2 text-slate-500">A visitor who came directly is in no row.</p>
      {isError && <p className="text-red-600">Could not load the sources.</p>}
      {data?.length === 0 && (
        <p className="text-slate-500">No visitor came from another site in this period.</p>
      )}
      {data && data.length > 0 && (
        <table className="w-full">
          <thead>
            <tr>
              <th className="pr-4 text-left">Source</th>
              <th className="pl-4 text-right">Visitors</th>
              <th className="pl-4 text-right">Started a scan</th>
              <th className="pl-4 text-right">Signed up</th>
            </tr>
          </thead>
          <tbody>
            {data.map(({ source, visitors, scans, signups }) => (
              <tr key={source} className="border-t">
                <td className="break-all py-1 pr-4">{source}</td>
                <td className={NUMBER_CELL}>{visitors}</td>
                <td className={NUMBER_CELL}>{scans}</td>
                <td className={NUMBER_CELL}>{signups}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

/** From the first page to a paid plan. */
export function FunnelCard({ period }: { period: Period }) {
  const { data, isLoading, isError } = useNumbers<Funnel>(
    withPeriod('/api/admin/analytics/funnel', period),
  );

  return (
    <Card>
      <CardHeader>
        <CardTitle>People without an account</CardTitle>
        <CardDescription>
          People only. A visitor scrolled, clicked or typed, and counts once a day. A visitor cannot
          be followed from one day to the next.{' '}
          {data?.visitorsSince && `Visitors are known from ${data.visitorsSince} on. `}
          <a href="/internal-browser" className="underline">
            Leave this browser out
          </a>
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {isLoading && <p className="text-sm text-slate-500">Loading…</p>}
        {isError && <p className="text-sm text-red-600">Could not load the funnel.</p>}
        {data && (
          <>
            <Bars totals={data.totals} />
            <Sources period={period} />
            <Days days={data.days} visitorsSince={data.visitorsSince} />
          </>
        )}
      </CardContent>
    </Card>
  );
}
