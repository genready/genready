import { useState, type JSX } from 'react';
import { CHANNELS, ORIGINS, type Channel, type Origin } from '@shared/accountOrigins';
import { useQuery } from '@tanstack/react-query';
import { CloudOnly } from '@/components/cloud-only';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { withPeriod, type Period } from '@/lib/analytics-period';
import { AccountTimeline } from './account-timeline';

/** One row of GET /api/admin/analytics/accounts. */
export interface AccountRow {
  id: string;
  email: string;
  plan: string;
  createdAt: string;
  activated: boolean;
  origin: Origin;
  lastActiveAt: string | null;
  channels: Channel[];
}

export interface AccountFilter {
  week?: string;
  activated?: boolean;
  feature?: string;
}

const labelOf = <Id extends string>(list: readonly { id: Id; label: string }[], id: Id) =>
  list.find((entry) => entry.id === id)?.label;

const day = (time: string) => time.slice(0, 10);

function addressOf(filter: AccountFilter, period: Period): string {
  const query = new URLSearchParams(
    Object.entries(filter).map(([key, value]) => [key, String(value)]),
  );
  return withPeriod(`/api/admin/analytics/accounts?${query}`, period);
}

function AccountTable({ rows, open }: { rows: AccountRow[]; open: (row: AccountRow) => void }) {
  return (
    <div className="max-h-[60vh] overflow-auto">
      <table className="w-full text-sm">
        <thead>
          <tr className="text-left">
            <th className="pr-4">Email</th>
            <CloudOnly>
              <th className="pr-4">Plan</th>
            </CloudOnly>
            <th className="pr-4">Signed up</th>
            <th className="pr-4">Started with</th>
            <th className="pr-4">Activated</th>
            <th className="pr-4">Last active</th>
            <th>Uses</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.id} className="border-t">
              <td className="py-1 pr-4">
                <button
                  type="button"
                  title={`Show the timeline of ${row.email}`}
                  onClick={() => open(row)}
                  className="rounded text-left underline decoration-slate-400 underline-offset-2 hover:decoration-slate-900"
                >
                  {row.email}
                </button>
              </td>
              <CloudOnly>
                <td className="pr-4">{row.plan}</td>
              </CloudOnly>
              <td className="whitespace-nowrap pr-4">{day(row.createdAt)}</td>
              <td className="pr-4">{labelOf(ORIGINS, row.origin)}</td>
              <td className="pr-4">{row.activated ? 'Yes' : 'No'}</td>
              <td className="whitespace-nowrap pr-4">
                {row.lastActiveAt ? day(row.lastActiveAt) : '-'}
              </td>
              <td>{row.channels.map((channel) => labelOf(CHANNELS, channel)).join(', ') || '-'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

interface AccountsProps {
  filter: AccountFilter;
  /** The period of the number. */
  period: Period;
}

function Accounts({ filter, period }: AccountsProps) {
  const { data, isError } = useQuery<AccountRow[]>({ queryKey: [addressOf(filter, period)] });
  const [account, setAccount] = useState<AccountRow | null>(null);
  if (account)
    return (
      <div className="space-y-3">
        <p className="flex flex-wrap items-baseline justify-between gap-2 text-sm">
          <strong>{account.email}</strong>
          <button type="button" className="underline" onClick={() => setAccount(null)}>
            Back to the list
          </button>
        </p>
        <AccountTimeline userId={account.id} />
      </div>
    );
  if (isError) return <p className="text-sm text-red-600">Could not load the accounts.</p>;
  if (!data) return <p className="text-sm text-slate-500">Loading…</p>;
  if (data.length === 0) return <p className="text-sm text-slate-500">No account to show.</p>;
  return <AccountTable rows={data} open={setAccount} />;
}

/** The accounts behind a number. Open while there is a filter. */
export function AccountsDialog({
  title,
  filter,
  period,
  onClose,
}: {
  title: string;
  filter: AccountFilter | null;
  period: Period;
  onClose: () => void;
}): JSX.Element {
  return (
    <Dialog open={filter !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-3xl">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>
            The newest 200 at most. A deleted account counts in the numbers, but it is not in this
            list.
          </DialogDescription>
        </DialogHeader>
        {filter && <Accounts filter={filter} period={period} />}
      </DialogContent>
    </Dialog>
  );
}
