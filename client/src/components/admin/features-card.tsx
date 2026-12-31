import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { selfHost } from '@/lib/self-host';
import { AccountsDialog } from './accounts-dialog';
import { CountButton, NUMBER_CELL } from './count-cell';

/** One row of GET /api/admin/analytics/features. */
export interface FeatureRow {
  id: string;
  label: string;
  accounts7: number;
  accounts30: number;
}

/** A self-hosted copy sells nothing. */
const CLOUD_FEATURES = ['upgrade_prompt', 'checkout'];

/** How many accounts used each feature. */
export function FeaturesCard() {
  const { data, isLoading, isError } = useQuery<FeatureRow[]>({
    queryKey: ['/api/admin/analytics/features'],
  });
  const [open, setOpen] = useState<FeatureRow | null>(null);
  const rows = data?.filter(({ id }) => !selfHost() || !CLOUD_FEATURES.includes(id));

  return (
    <Card>
      <CardHeader>
        <CardTitle>Features</CardTitle>
        <CardDescription>
          The accounts that used each feature, without our own. An account counts once.
        </CardDescription>
      </CardHeader>
      <CardContent>
        {isLoading && <p className="text-sm text-slate-500">Loading…</p>}
        {isError && <p className="text-sm text-red-600">Could not load the features.</p>}
        {rows && (
          <table className="w-full text-sm">
            <thead>
              <tr>
                <th className="pr-4 text-left">Feature</th>
                <th className="pl-4 text-right">7 days</th>
                <th className="pl-4 text-right">30 days</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.id} className="border-t">
                  <td className="py-1 pr-4">{row.label}</td>
                  <td className={NUMBER_CELL}>{row.accounts7}</td>
                  <td className={NUMBER_CELL}>
                    <CountButton
                      count={row.accounts30}
                      label={`Show the accounts: ${row.label}`}
                      onOpen={() => setOpen(row)}
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </CardContent>
      <AccountsDialog
        title={open ? `${open.label}, 30 days` : ''}
        filter={open && { feature: open.id }}
        onClose={() => setOpen(null)}
      />
    </Card>
  );
}
