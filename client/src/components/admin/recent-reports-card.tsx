import type { JSX } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Eye } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { withWho, type Who } from './traffic-switch';

/** One row of GET /api/admin/analytics/recent-reports. */
interface RecentReport {
  id: string;
  url: string;
  status: string;
  overallScore: number | null;
  userEmail: string | null;
  sessionId: string | null;
  createdAt: string;
}

/** The last 50 scans of a page. */
export function RecentReportsCard({ who }: { who: Who }): JSX.Element {
  const { data: reports = [], isLoading } = useQuery<RecentReport[]>({
    queryKey: [withWho('/api/admin/analytics/recent-reports?limit=50', who)],
  });
  return (
    <Card>
      <CardHeader>
        <CardTitle>Recent Reports</CardTitle>
        <CardDescription>Latest analysis reports with target URLs and results</CardDescription>
      </CardHeader>
      <CardContent>
        {isLoading ? (
          <div className="text-center py-8 text-slate-500">Loading...</div>
        ) : reports.length === 0 ? (
          <div className="text-center py-8 text-slate-500">No reports yet</div>
        ) : (
          <div className="overflow-x-auto max-h-96 overflow-y-auto">
            <table className="w-full text-sm">
              <thead className="sticky top-0 bg-white">
                <tr>
                  <th className="text-left p-2 font-medium">URL</th>
                  <th className="text-left p-2 font-medium">User</th>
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
