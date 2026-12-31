import type { ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { CountCell } from './count-cell';

interface PlanChange {
  at: string;
  kind: string;
  fromPlan: string | null;
  toPlan: string | null;
  detail: string | null;
  userId: string | null;
}

/** The answer of GET /api/admin/analytics/plans. */
export interface PlansView {
  now: { customers: number; trials: number; cancelScheduled: number };
  last90: { started: number; trialsEndedUnpaid: number; customersEnded: number; deleted: number };
  customersAtMonthStart: number;
  customersEndedThisMonth: number;
  reasons: { reason: string; count: number }[];
  rows: PlanChange[];
}

/** `too_expensive` is "Too expensive". */
function words(value: string): string {
  const text = value.replaceAll('_', ' ');
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function describeChange({ kind, fromPlan, toPlan, detail }: PlanChange): string {
  if (kind === 'plan_changed') return `Plan changed: ${fromPlan ?? 'none'} to ${toPlan ?? 'none'}`;
  if (kind === 'deleted') return `Account deleted on ${fromPlan ?? 'no plan'}`;
  if (kind === 'cancel_scheduled' && detail) return `Cancel scheduled: ${words(detail)}`;
  return words(kind);
}

function Numbers({ title, rows }: { title: string; rows: [label: string, value: ReactNode][] }) {
  return (
    <div>
      <h3 className="mb-1 text-sm font-semibold">{title}</h3>
      <dl className="text-sm">
        {rows.map(([label, value]) => (
          <div key={label} className="flex justify-between border-t py-1">
            <dt>{label}</dt>
            <dd className="tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

function Changes({ rows }: { rows: PlanChange[] }) {
  return (
    <details className="text-sm">
      <summary className="cursor-pointer text-slate-600">Last changes ({rows.length})</summary>
      <table className="mt-2 w-full">
        <thead className="sr-only">
          <tr>
            <th>Day</th>
            <th>Change</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row, i) => (
            <tr key={`${row.at}:${i}`} className="border-t">
              <td className="whitespace-nowrap py-1 pr-4">{row.at.slice(0, 10)}</td>
              <td>{describeChange(row)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </details>
  );
}

function Plans({ view }: { view: PlansView }) {
  const { now, last90, reasons, rows } = view;
  return (
    <>
      <div className="grid gap-6 md:grid-cols-3">
        <Numbers
          title="Now"
          rows={[
            ['Customers', now.customers],
            ['Trials', now.trials],
            ['Cancellation scheduled', now.cancelScheduled],
            [
              'Lost this month',
              <CountCell
                key="lost"
                k={view.customersEndedThisMonth}
                n={view.customersAtMonthStart}
              />,
            ],
          ]}
        />
        <Numbers
          title="Last 90 days"
          rows={[
            ['Plans started', last90.started],
            ['Trials ended without payment', last90.trialsEndedUnpaid],
            ['Customers lost', last90.customersEnded],
            ['Accounts deleted', last90.deleted],
          ]}
        />
        {reasons.length > 0 ? (
          <Numbers
            title="Reasons, 90 days"
            rows={reasons.map(({ reason, count }) => [words(reason), count])}
          />
        ) : (
          <p className="text-sm text-slate-500">No cancellation with a reason yet.</p>
        )}
      </div>
      <Changes rows={rows} />
    </>
  );
}

/** Who pays, who tries and who leaves. For the cloud only. */
export function PlansCard() {
  const { data, isLoading, isError } = useQuery<PlansView>({
    queryKey: ['/api/admin/analytics/plans'],
  });

  return (
    <Card>
      <CardHeader>
        <CardTitle>Plans and churn</CardTitle>
        <CardDescription>
          A customer has paid at least once. "Lost this month" compares the customers who left with
          the customers of the first day of the month (UTC). A customer who started and left in the
          same month is only in the first of the two numbers.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {isLoading && <p className="text-sm text-slate-500">Loading…</p>}
        {isError && <p className="text-sm text-red-600">Could not load the plans.</p>}
        {data && <Plans view={data} />}
      </CardContent>
    </Card>
  );
}
