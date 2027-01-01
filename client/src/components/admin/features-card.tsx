import { useState, type JSX } from 'react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { withPeriod, type Period } from '@/lib/analytics-period';
import { selfHost } from '@/lib/self-host';
import { AccountsDialog } from './accounts-dialog';
import { BarList } from './bar-list';
import { useNumbers } from './use-numbers';

/** One row of GET /api/admin/analytics/features. */
export interface FeatureRow {
  id: string;
  label: string;
  accounts: number;
}

/** A self-hosted copy sells nothing. */
const CLOUD_FEATURES = ['upgrade_prompt', 'checkout'];

/** How many accounts used each feature, the most used one first. */
export function FeaturesCard({ period }: { period: Period }): JSX.Element {
  const { data, isLoading, isError } = useNumbers<FeatureRow[]>(
    withPeriod('/api/admin/analytics/features', period),
  );
  const [open, setOpen] = useState<FeatureRow | null>(null);
  const rows = data?.filter(({ id }) => !selfHost() || !CLOUD_FEATURES.includes(id)) ?? [];
  const used = rows.filter(({ accounts }) => accounts > 0).sort((a, b) => b.accounts - a.accounts);
  const unused = rows.filter(({ accounts }) => accounts === 0);

  return (
    <Card>
      <CardHeader>
        <CardTitle>Features</CardTitle>
        <CardDescription>
          How many accounts used each feature in this period, without our own. An account counts
          once. Select a feature to see its accounts.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {isLoading && <p className="text-sm text-slate-500">Loading…</p>}
        {isError && <p className="text-sm text-red-600">Could not load the features.</p>}
        {used.length > 0 && (
          <BarList
            label="Accounts of each feature"
            rows={used.map((row) => ({
              id: row.id,
              label: row.label,
              value: row.accounts,
              onOpen: () => setOpen(row),
            }))}
          />
        )}
        {unused.length > 0 && (
          <div className="text-sm">
            <h3 className="font-semibold">Nobody used these in this period</h3>
            <p className="mt-1 text-slate-600">{unused.map(({ label }) => label).join(', ')}</p>
          </div>
        )}
      </CardContent>
      <AccountsDialog
        title={open?.label ?? ''}
        filter={open && { feature: open.id }}
        period={period}
        onClose={() => setOpen(null)}
      />
    </Card>
  );
}
