import type { JSX } from 'react';
import { CHANNELS } from '@shared/accountOrigins';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { dayText, type Period } from '@/lib/analytics-period';
import { BarList, partText } from './bar-list';
import { useCohorts, type Cohorts } from './use-cohorts';

/** Each week of sign-ups in one row. A stronger blue is a larger part of the accounts. */
function Weeks({ rows, weeks }: { rows: Cohorts['rows']; weeks: number }) {
  return (
    <details className="text-sm">
      <summary className="cursor-pointer text-slate-600">Each week of sign-ups</summary>
      <div className="mt-2 overflow-x-auto">
        <table className="w-full border-separate border-spacing-0.5">
          <thead>
            <tr>
              <th className="whitespace-nowrap pr-4 text-left">Week from</th>
              {Array.from({ length: weeks }, (_, i) => (
                <th key={i} className="whitespace-nowrap px-2 text-center">{`Week ${i + 1}`}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows
              .filter(({ accounts }) => accounts > 0)
              .map(({ week, accounts, active }) => (
                <tr key={week}>
                  <td className="whitespace-nowrap py-1 pr-4">{dayText(week)}</td>
                  {Array.from({ length: weeks }, (_, i) => (
                    <td
                      key={i}
                      className="whitespace-nowrap rounded px-2 text-center tabular-nums"
                      style={
                        i < active.length
                          ? { background: `rgb(37 125 224 / ${(active[i] / accounts) * 0.45})` }
                          : undefined
                      }
                    >
                      {i < active.length ? partText(active[i], accounts) : ''}
                    </td>
                  ))}
                </tr>
              ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}

function Return({ rows, total }: Cohorts) {
  const weeks = total.active.filter(({ accounts }) => accounts > 0);
  if (weeks.length === 0)
    return (
      <p className="text-sm text-slate-500">
        No new account of this period has a complete week after its sign-up yet. Choose a longer
        period.
      </p>
    );
  return (
    <>
      <div>
        <h3 className="mb-1 font-semibold">Came back in the weeks after the sign-up</h3>
        <BarList
          label="Came back in the weeks after the sign-up"
          rows={weeks.map(({ accounts, active }, i) => ({
            id: String(i),
            label: `Week ${i + 1}`,
            value: active,
            total: accounts,
          }))}
        />
      </div>
      <Weeks rows={rows} weeks={weeks.length} />
      <div>
        <h3 className="mb-1 font-semibold">Where they work when they come back</h3>
        <BarList
          label="Where they work when they come back"
          rows={CHANNELS.map(({ id, label }) => ({ id, label, value: total.channels[id] }))}
        />
      </div>
    </>
  );
}

/** How many new accounts come back. */
export function ReturnCard({ period }: { period: Period }): JSX.Element {
  const { data, isLoading, isError } = useCohorts(period);
  return (
    <Card>
      <CardHeader>
        <CardTitle>Return</CardTitle>
        <CardDescription>
          The accounts that signed up in this period and did something in a later week. Only
          complete weeks count, from Monday (UTC), so a later week has fewer accounts.{' '}
          {data &&
            `Exact from ${dayText(data.exactFrom)} on. Before that day, the use of the website is missing.`}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-6">
        {isLoading && <p className="text-sm text-slate-500">Loading…</p>}
        {isError && <p className="text-sm text-red-600">Could not load the accounts.</p>}
        {data && <Return {...data} />}
      </CardContent>
    </Card>
  );
}
