import type { JSX } from 'react';
import { CHANNELS, type Channel } from '@shared/accountOrigins';
import { Eye } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { withPeriod, type Period } from '@/lib/analytics-period';
import { useNumbers } from './use-numbers';
import { withWho, type Who } from './traffic-switch';

/** One row of GET /api/admin/analytics/recent-reports. */
interface RecentReport {
  id: string;
  url: string;
  status: string;
  overallScore: number | null;
  userEmail: string | null;
  /** Where somebody started it. */
  channel: Channel;
  sessionId: string | null;
  createdAt: string;
}

interface RecentReportsCardProps {
  who: Who;
  period: Period;
}

/** The last 50 scans of a page in the period. */
export function RecentReportsCard({ who, period }: RecentReportsCardProps): JSX.Element {
  const { data: reports = [], isLoading } = useNumbers<RecentReport[]>(
    withPeriod(withWho('/api/admin/analytics/recent-reports?limit=50', who), period),
  );
  return (
    <Card>
      <CardHeader>
        <CardTitle>Recent Reports</CardTitle>
        <CardDescription>The last 50 page scans of this period</CardDescription>
      </CardHeader>
      <CardContent>
        {isLoading ? (
          <div className="text-center py-8 text-slate-500">Loading...</div>
        ) : reports.length === 0 ? (
          <div className="text-center py-8 text-slate-500">No reports in this period</div>
        ) : (
          <div className="overflow-x-auto max-h-96 overflow-y-auto">
            <table className="w-full text-sm">
              <thead className="sticky top-0 bg-white">
                <tr>
                  <th className="text-left p-2 font-medium">URL</th>
                  <th className="text-left p-2 font-medium">User</th>
                  <th className="text-left p-2 font-medium">Source</th>
                  <th className="text-left p-2 font-medium">Score</th>
                  <th className="text-left p-2 font-medium">Status</th>
                  <th className="text-left p-2 font-medium">Date</th>
                  <th className="text-left p-2 font-medium">View</th>
                </tr>
              </thead>
              <tbody>
                {reports.map((r) => (
                  <tr key={r.id} className="border-t hover:bg-slate-50">
                    <td className="p-2 max-w-xs truncate" title={r.url}>
                      <a
                        href={r.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-blue-600 hover:underline"
                      >
                        {r.url.replace(/^https?:\/\//, '').slice(0, 50)}
                        {r.url.replace(/^https?:\/\//, '').length > 50 ? '...' : ''}
                      </a>
                    </td>
                    <td className="p-2 text-slate-600">
                      {r.userEmail ||
                        (r.sessionId ? `Session: ${r.sessionId.slice(0, 8)}...` : '\u2014')}
                    </td>
                    <td className="whitespace-nowrap p-2 text-slate-600">
                      {CHANNELS.find(({ id }) => id === r.channel)?.label}
                    </td>
                    <td className="p-2 font-medium">
                      {r.overallScore != null ? `${r.overallScore}/100` : '\u2014'}
                    </td>
                    <td className="p-2">
                      <Badge
                        variant={
                          r.status === 'complete'
                            ? 'default'
                            : r.status === 'failed'
                              ? 'destructive'
                              : 'secondary'
                        }
                      >
                        {r.status}
                      </Badge>
                    </td>
                    <td className="p-2 text-slate-500">{new Date(r.createdAt).toLocaleString()}</td>
                    <td className="p-2">
                      <a href={`/report/${r.id}`} target="_blank" rel="noopener noreferrer">
                        <Button variant="ghost" size="sm">
                          <Eye className="w-4 h-4" />
                        </Button>
                      </a>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
