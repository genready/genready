import type { JSX, ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { RecentReportsCard } from './recent-reports-card';
import { TrafficSwitch, withWho, type WhoChoice } from './traffic-switch';
import { useOverview } from './use-overview';

/** The server gives today and its difference from yesterday. */
function newToday(today = 0, change = 0): string {
  return `New today: ${today} (yesterday: ${today - change})`;
}

interface TileProps {
  label: string;
  value: ReactNode;
  note?: string;
}

function Tile({ label, value, note }: TileProps) {
  return (
    <Card>
      <CardHeader>
        <CardDescription>{label}</CardDescription>
        <CardTitle>{value ?? '-'}</CardTitle>
      </CardHeader>
      {note && <CardContent className="text-sm text-slate-500">{note}</CardContent>}
    </Card>
  );
}

function ChartCard({ title, children }: { title: string; children: JSX.Element }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>{title}</CardTitle>
      </CardHeader>
      <CardContent className="h-72">
        <ResponsiveContainer width="100%" height="100%">
          {children}
        </ResponsiveContainer>
      </CardContent>
    </Card>
  );
}

interface DaysChartProps {
  title: string;
  metric: 'signups' | 'reports';
  color: string;
}

function DaysChart({ title, metric, color, who }: DaysChartProps & Pick<WhoChoice, 'who'>) {
  const { data = [] } = useQuery<{ date: string; value: number }[]>({
    queryKey: [withWho(`/api/admin/analytics/timeseries?metric=${metric}&period=day&days=30`, who)],
  });
  return (
    <ChartCard title={title}>
      <LineChart data={data}>
        <CartesianGrid strokeDasharray="3 3" />
        <XAxis dataKey="date" />
        <YAxis />
        <Tooltip />
        <Line
          type="monotone"
          dataKey="value"
          stroke={color}
          strokeWidth={2}
          label={{ position: 'top', fill: color, fontSize: 12 }}
        />
      </LineChart>
    </ChartCard>
  );
}

/** How many accounts and scans there are, and the last scans. */
export function AccountsAndScans({ who, onWhoChange }: WhoChoice): JSX.Element {
  const overview = useOverview(who);
  return (
    <>
      <TrafficSwitch who={who} onChange={onWhoChange} />
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-4">
        <Tile
          label="Total Users"
          value={overview?.totalUsers}
          note={newToday(overview?.signupsToday, overview?.usersDailyChange)}
        />
        <Tile
          label="Total Reports"
          value={overview?.totalReports}
          note={newToday(overview?.reportsToday, overview?.reportsDailyChange)}
        />
        <Tile label="Active Users Today" value={overview?.activeUsersToday} />
        <Tile
          label="Scan Success Rate (30d)"
          value={overview?.scanSuccessRate == null ? '-' : `${overview.scanSuccessRate}%`}
        />
      </div>
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <DaysChart title="Signups (30d)" metric="signups" color="#2563eb" who={who} />
        <DaysChart title="Reports (30d)" metric="reports" color="#16a34a" who={who} />
      </div>
      <RecentReportsCard who={who} />
      <ChartCard title="Top Domains">
        <BarChart data={overview?.topDomains ?? []}>
          <CartesianGrid strokeDasharray="3 3" />
          <XAxis dataKey="domain" hide />
          <YAxis />
          <Tooltip />
          <Bar
            dataKey="count"
            fill="#2563eb"
            label={{ position: 'top', fill: '#2563eb', fontSize: 12 }}
          />
        </BarChart>
      </ChartCard>
    </>
  );
}
