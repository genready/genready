import type { JSX } from 'react';
import { useQuery } from '@tanstack/react-query';
import { CloudOnly } from '@/components/cloud-only';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { TrafficSwitch, withWho, type WhoChoice } from './traffic-switch';

/** One row of GET /api/admin/analytics/power-users. */
interface PowerUser {
  id: string;
  email: string;
  plan: string;
  signupDate: string | null;
  totalScans: number;
  lastActive: string | null;
}

const day = (value: string | null) => (value ? new Date(value).toLocaleDateString() : '-');

/** The accounts with the most scans. */
export function PowerUsersCard({ who, onWhoChange }: WhoChoice): JSX.Element {
  const { data: users = [] } = useQuery<PowerUser[]>({
    queryKey: [withWho('/api/admin/analytics/power-users', who)],
  });
  return (
    <Card>
      <CardHeader className="space-y-3">
        <CardTitle>Power Users</CardTitle>
        <TrafficSwitch who={who} onChange={onWhoChange} />
      </CardHeader>
      <CardContent className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr>
              <th className="pr-4 text-left">Email</th>
              <CloudOnly>
                <th className="pr-4 text-left">Plan</th>
              </CloudOnly>
              <th className="pr-4 text-left">Signup Date</th>
              <th className="pr-6 text-right">Total Scans</th>
              <th className="text-left">Last Active</th>
            </tr>
          </thead>
          <tbody>
            {users.map((user) => (
              <tr key={user.id} className="border-t">
                <td className="py-2 pr-4">{user.email}</td>
                <CloudOnly>
                  <td className="pr-4">{user.plan}</td>
                </CloudOnly>
                <td className="pr-4">{day(user.signupDate)}</td>
                <td className="pr-6 text-right">{user.totalScans}</td>
                <td>{day(user.lastActive)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </CardContent>
    </Card>
  );
}
