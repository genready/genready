import { Fragment, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { CloudOnly } from '@/components/cloud-only';

type Step = 'visitors' | 'scans' | 'reports' | 'signups' | 'paid';
type Counts = Record<Step, number>;

/** The answer of GET /api/admin/analytics/funnel. */
export interface Funnel {
  days: (Counts & { date: string })[];
  totals: Counts;
}

const STEPS: { id: Step; label: string }[] = [
  { id: 'visitors', label: 'Visitors' },
  { id: 'scans', label: 'Started a scan' },
  { id: 'reports', label: 'Opened a report' },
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

function Days({ days }: { days: Funnel['days'] }) {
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
                    <td className="pl-4 text-right tabular-nums">{day[id]}</td>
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

/** From the first page to a paid plan, over the last 30 days. */
export function FunnelCard() {
  const { data, isLoading, isError } = useQuery<Funnel>({
    queryKey: ['/api/admin/analytics/funnel'],
  });

  return (
    <Card>
      <CardHeader>
        <CardTitle>Funnel (30 days)</CardTitle>
        <CardDescription>
          People only. A visitor counts once a day.{' '}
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
            <Days days={data.days} />
          </>
        )}
      </CardContent>
    </Card>
  );
}
