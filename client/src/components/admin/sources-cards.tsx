import type { JSX, ReactNode } from 'react';
import {
  SOURCE_KINDS,
  type CountryRow,
  type SourceRow,
  type Sources,
} from '@shared/trafficSources';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { withPeriod, type Period } from '@/lib/analytics-period';
import { BarList, type BarRow } from './bar-list';
import { NUMBER_CELL } from './count-cell';
import { useNumbers } from './use-numbers';

/** The rest of a longer list is in a part that opens. */
const SHOWN = 10;

const names = new Intl.DisplayNames('en', { type: 'region' });
const countryName = (code: string | null): string => (code ? (names.of(code) ?? code) : 'Unknown');

type Row = Pick<SourceRow, 'visitors' | 'scans' | 'signups'> & { name: string };

function Table({ first, rows }: { first: string; rows: Row[] }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm [&_td:first-child]:min-w-24">
        <thead>
          <tr>
            <th className="pr-4 text-left">{first}</th>
            <th className="pl-4 text-right">Visitors</th>
            <th className="pl-4 text-right">Scans</th>
            <th className="whitespace-nowrap pl-4 text-right">Sign-ups</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(({ name, visitors, scans, signups }) => (
            <tr key={name} className="border-t">
              <td className="py-1 pr-4 [overflow-wrap:anywhere]">{name}</td>
              <td className={NUMBER_CELL}>{visitors}</td>
              <td className={NUMBER_CELL}>{scans}</td>
              <td className={NUMBER_CELL}>{signups}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

interface ListCardProps {
  title: string;
  text: ReactNode;
  bars: BarRow[];
  first: string;
  rows: Row[] | undefined;
  isError: boolean;
}

function ListCard({ title, text, bars, first, rows, isError }: ListCardProps) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>{title}</CardTitle>
        <CardDescription>{text}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-6">
        {isError && <p className="text-sm text-red-600">Could not load these numbers.</p>}
        {!rows && !isError && <p className="text-sm text-slate-500">Loading…</p>}
        {rows?.length === 0 && (
          <p className="text-sm text-slate-500">No visitor and no sign-up in this period.</p>
        )}
        {rows && rows.length > 0 && (
          <>
            {bars.length > 0 && <BarList label={`${title}: visitors`} rows={bars} />}
            <Table first={first} rows={rows.slice(0, SHOWN)} />
            {rows.length > SHOWN && (
              <details className="text-sm">
                <summary className="cursor-pointer text-slate-600">
                  {rows.length - SHOWN} more
                </summary>
                <div className="mt-2">
                  <Table first={first} rows={rows.slice(SHOWN)} />
                </div>
              </details>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}

const kindBars = (sources: SourceRow[]): BarRow[] =>
  SOURCE_KINDS.map(({ id, label }) => ({
    id,
    label,
    value: sources.filter(({ kind }) => kind === id).reduce((sum, row) => sum + row.visitors, 0),
  })).filter(({ value }) => value > 0);

const countryBars = (countries: CountryRow[]): BarRow[] =>
  countries
    .filter(({ visitors }) => visitors > 0)
    .slice(0, SHOWN)
    .map(({ country, visitors }) => ({
      id: country ?? '',
      label: countryName(country),
      value: visitors,
    }));

/** Where the people come from: the site before ours, and the country. */
export function SourcesCards({ period }: { period: Period }): JSX.Element {
  const { data, isError } = useNumbers<Sources>(withPeriod('/api/admin/analytics/sources', period));
  return (
    <div className="grid grid-cols-1 items-start gap-6 xl:grid-cols-2">
      <ListCard
        title="Where visitors come from"
        text="Direct or unknown: a typed address, a bookmark, or an app that does not name itself. The source of a sign-up is known from 31 Dec 2026 on."
        bars={kindBars(data?.sources ?? [])}
        first="Source"
        rows={data?.sources.map((row) => ({
          ...row,
          name: row.kind === 'campaign' ? `${row.name} (campaign)` : row.name,
        }))}
        isError={isError}
      />
      <ListCard
        title="Countries"
        text={
          <>
            From the shortened IP address, so a VPN shows its own country. Data:{' '}
            <a href="https://www.nro.net" className="underline">
              NRO
            </a>
            .
          </>
        }
        bars={countryBars(data?.countries ?? [])}
        first="Country"
        rows={data?.countries.map((row) => ({ ...row, name: countryName(row.country) }))}
        isError={isError}
      />
    </div>
  );
}
