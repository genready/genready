import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import {
  AccountsDialog,
  CHANNEL_LABELS,
  type AccountFilter,
  type Channel,
} from './accounts-dialog';
import { CountButton, CountCell, NUMBER_CELL } from './count-cell';

type Origin = 'web' | 'agent' | 'wordpress';
interface Activation {
  accounts: number;
  activated: number;
}
interface CohortRow extends Activation {
  week: string;
  origins: Record<Origin, Activation>;
  medianHoursToFirstScan: number | null;
  active: number[];
  channels: Record<Channel, number>;
}

/** The answer of GET /api/admin/analytics/cohorts. */
export interface Cohorts {
  exactFrom: string;
  rows: CohortRow[];
}

const ORIGINS: [Origin, string][] = [
  ['web', 'Website'],
  ['agent', 'AI agent'],
  ['wordpress', 'WordPress'],
];
const CHANNELS = Object.entries(CHANNEL_LABELS) as [Channel, string][];
const HEAD_CELL = 'whitespace-nowrap pl-4 text-right';
const WEEK_CELL = 'whitespace-nowrap py-1 pr-4';

type Open = (title: string, filter: AccountFilter) => void;

function Activated({ rows, open }: { rows: CohortRow[]; open: Open }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr>
            <th className="pr-4 text-left">Week from</th>
            <th className={HEAD_CELL}>New accounts</th>
            <th className={HEAD_CELL}>Activated</th>
            {ORIGINS.map(([id, label]) => (
              <th key={id} className={HEAD_CELL}>
                {label}
              </th>
            ))}
            <th className={HEAD_CELL}>Median time to first scan</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(({ week, accounts, activated, origins, medianHoursToFirstScan }) => (
            <tr key={week} className="border-t">
              <td className={WEEK_CELL}>{week}</td>
              <td className={NUMBER_CELL}>
                <CountButton
                  count={accounts}
                  label={`Show the new accounts of ${week}`}
                  onOpen={() => open(`New accounts, week from ${week}`, { week })}
                />
              </td>
              <td className={NUMBER_CELL}>
                <CountCell
                  k={activated}
                  n={accounts}
                  label={`Show the activated accounts of ${week}`}
                  onOpen={() =>
                    open(`Activated accounts, week from ${week}`, { week, activated: true })
                  }
                />
              </td>
              {ORIGINS.map(([id]) => (
                <td key={id} className={NUMBER_CELL}>
                  <CountCell k={origins[id].activated} n={origins[id].accounts} />
                </td>
              ))}
              <td className={NUMBER_CELL}>
                {medianHoursToFirstScan === null ? '-' : `${medianHoursToFirstScan} h`}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Return({ rows }: { rows: CohortRow[] }) {
  const weeks = Array.from(
    { length: Math.max(0, ...rows.map((row) => row.active.length)) },
    (_, i) => i,
  );
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr>
            <th className="pr-4 text-left">Week from</th>
            {weeks.map((i) => (
              <th key={i} className={HEAD_CELL}>{`Week ${i + 1}`}</th>
            ))}
            {CHANNELS.map(([id, label]) => (
              <th key={id} className={HEAD_CELL}>
                {label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map(({ week, accounts, active, channels }) => (
            <tr key={week} className="border-t">
              <td className={WEEK_CELL}>{week}</td>
              {weeks.map((i) => (
                <td key={i} className={`${NUMBER_CELL} whitespace-nowrap`}>
                  {i < active.length && <CountCell k={active[i]} n={accounts} />}
                </td>
              ))}
              {CHANNELS.map(([id]) => (
                <td key={id} className={NUMBER_CELL}>
                  {channels[id]}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** How many new accounts get a result, and how many come back. One row for each week of sign-ups. */
export function CohortsCard() {
  const { data, isLoading, isError } = useQuery<Cohorts>({
    queryKey: ['/api/admin/analytics/cohorts'],
  });
  const [list, setList] = useState<{ title: string; filter: AccountFilter } | null>(null);

  return (
    <Card>
      <CardHeader>
        <CardTitle>New accounts and activation</CardTitle>
        <CardDescription>
          Activated: a finished scan within 7 days after the sign-up. An account younger than 7 days
          can still become activated. A week starts on Monday (UTC). The middle columns show where
          the account started.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {isLoading && <p className="text-sm text-slate-500">Loading…</p>}
        {isError && <p className="text-sm text-red-600">Could not load the accounts.</p>}
        {data && (
          <>
            <Activated rows={data.rows} open={(title, filter) => setList({ title, filter })} />
            <div className="pt-4">
              <h3 className="font-semibold leading-none tracking-tight">Return</h3>
              <p className="mt-1.5 text-sm text-muted-foreground">
                The accounts that did something in each week after the week of the sign-up, and
                where. {`Exact from ${data.exactFrom}. Older weeks show fewer accounts.`}
              </p>
            </div>
            <Return rows={data.rows} />
          </>
        )}
      </CardContent>
      <AccountsDialog
        title={list?.title ?? ''}
        filter={list?.filter ?? null}
        onClose={() => setList(null)}
      />
    </Card>
  );
}
