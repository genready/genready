import { useState, type JSX } from 'react';
import { ORIGINS } from '@shared/accountOrigins';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { dayText, type Period } from '@/lib/analytics-period';
import { AccountsDialog, type AccountFilter } from './accounts-dialog';
import { BarList, partText } from './bar-list';
import { ColumnChart } from './column-chart';
import { CountButton, CountCell, NUMBER_CELL } from './count-cell';
import { useCohorts, type Cohorts } from './use-cohorts';

const SERIES = [
  { id: 'activated', label: 'Activated', color: '#257de0' },
  { id: 'open', label: 'Not activated', color: '#cbd5e1' },
];

const hoursText = (hours: number) => (hours <= 1 ? '1 hour or less' : `${hours} hours or less`);

type Open = (title: string, filter: AccountFilter) => void;

function Weeks({ rows, open }: { rows: Cohorts['rows']; open: Open }) {
  return (
    <details className="text-sm">
      <summary className="cursor-pointer text-slate-600">The accounts of each week</summary>
      <table className="mt-2 w-full">
        <thead>
          <tr>
            <th className="pr-4 text-left">Week from</th>
            <th className="pl-4 text-right">New accounts</th>
            <th className="pl-4 text-right">Activated</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(({ week, accounts, activated }) => (
            <tr key={week} className="border-t">
              <td className="whitespace-nowrap py-1 pr-4">{dayText(week)}</td>
              <td className={NUMBER_CELL}>
                <CountButton
                  count={accounts}
                  label={`Show the new accounts of ${week}`}
                  onOpen={() => open(`New accounts, week from ${dayText(week)}`, { week })}
                />
              </td>
              <td className={NUMBER_CELL}>
                <CountCell
                  k={activated}
                  n={accounts}
                  label={`Show the activated accounts of ${week}`}
                  onOpen={() =>
                    open(`Activated accounts, week from ${dayText(week)}`, {
                      week,
                      activated: true,
                    })
                  }
                />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </details>
  );
}

function Activation({ data, open }: { data: Cohorts; open: Open }) {
  const { total, rows } = data;
  if (total.accounts === 0)
    return <p className="text-sm text-slate-500">Nobody signed up in this period.</p>;
  const columns = [...rows].reverse().map(({ week, accounts, activated }) => ({
    date: week,
    activated,
    open: accounts - activated,
  }));
  return (
    <>
      <p className="text-sm">
        <strong className="text-2xl font-semibold tabular-nums">
          {partText(total.activated, total.accounts)}
        </strong>{' '}
        new accounts activated.{' '}
        {total.medianHoursToFirstScan !== null &&
          `Half of them finished the first scan in ${hoursText(total.medianHoursToFirstScan)}.`}
      </p>
      <ColumnChart
        title="New accounts of each week"
        rows={columns}
        series={SERIES}
        bucket="week"
        hasTable={false}
      />
      <Weeks rows={rows} open={open} />
      <div>
        <h3 className="mb-1 font-semibold">Activated, by where the account started</h3>
        <BarList
          label="Activated, by where the account started"
          rows={ORIGINS.map(({ id, label }) => ({
            id,
            label,
            value: total.origins[id].activated,
            total: total.origins[id].accounts,
          })).filter((row) => row.total > 0)}
        />
      </div>
    </>
  );
}

/** How many new accounts get a result. */
export function ActivationCard({ period }: { period: Period }): JSX.Element {
  const { data, isLoading, isError } = useCohorts(period);
  const [list, setList] = useState<{ title: string; filter: AccountFilter } | null>(null);
  return (
    <Card>
      <CardHeader>
        <CardTitle>New accounts and activation</CardTitle>
        <CardDescription>
          The accounts that signed up in this period, without our own. Activated: a finished scan
          within 7 days after the sign-up. An account younger than 7 days can still become
          activated.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-6">
        {isLoading && <p className="text-sm text-slate-500">Loading…</p>}
        {isError && <p className="text-sm text-red-600">Could not load the accounts.</p>}
        {data && <Activation data={data} open={(title, filter) => setList({ title, filter })} />}
      </CardContent>
      <AccountsDialog
        title={list?.title ?? ''}
        filter={list?.filter ?? null}
        period={period}
        onClose={() => setList(null)}
      />
    </Card>
  );
}
