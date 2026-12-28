import { useState } from 'react';
import { Link } from 'wouter';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import {
  useScheduledScans,
  useCreateScheduledScan,
  useUpdateScheduledScan,
  useScheduledScanHistory,
} from '@/hooks/use-scheduled-scans';
import { describeScheduleError } from '@/lib/schedule-errors';
import { useToast } from '@/hooks/use-toast';
import { useCanEmail } from '@/hooks/use-can-email';
import type { ScheduledScan } from '@/lib/api-scheduled-scans';

type Cadence = 'daily' | 'weekly' | 'monthly';

function formatNextRun(dateStr: string): string {
  const date = new Date(dateStr);
  const now = new Date();
  const diffMs = date.getTime() - now.getTime();
  const diffH = Math.round(diffMs / (1000 * 60 * 60));
  const diffD = Math.ceil(diffMs / (1000 * 60 * 60 * 24));

  if (diffH <= 1) return 'Soon';
  if (diffH < 24) return `In ${diffH} hours`;
  if (diffD === 1) return 'Tomorrow';
  return date.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
}

function ActiveSchedule({ scan }: { scan: ScheduledScan }) {
  const update = useUpdateScheduledScan();
  const { toast } = useToast();
  const { data: historyData } = useScheduledScanHistory(scan.id);

  const reports = historyData?.reports ?? [];
  const delta =
    reports.length >= 2
      ? Math.round((reports[0].finalScores?.overall ?? 0) - (reports[1].finalScores?.overall ?? 0))
      : null;

  async function handleToggle(enabled: boolean) {
    try {
      await update.mutateAsync({ id: scan.id, enabled });
    } catch {
      toast({ title: 'Failed to update', variant: 'destructive' });
    }
  }

  return (
    <Card className="mb-10 border-0 shadow-lg shadow-slate-200/50 rounded-xl overflow-hidden">
      <CardContent className="p-8 md:p-10">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h3 className="text-xl font-semibold text-slate-900">Recurring Scans</h3>
            <p className="text-sm text-slate-500 mt-1 capitalize">{scan.cadence} scan</p>
          </div>
          <div className="flex items-center gap-2.5">
            <span className="text-sm text-slate-500">{scan.enabled ? 'Active' : 'Paused'}</span>
            <Switch
              checked={scan.enabled}
              onCheckedChange={handleToggle}
              disabled={update.isPending}
            />
          </div>
        </div>

        <div className="mt-6 flex flex-wrap gap-8 border-t border-slate-100 pt-5">
          <div>
            <p className="text-xs font-medium text-slate-400 uppercase tracking-wide mb-1">
              Next scan
            </p>
            <p className="text-sm font-medium text-slate-700">{formatNextRun(scan.nextRunAt)}</p>
          </div>
          {delta !== null && (
            <div>
              <p className="text-xs font-medium text-slate-400 uppercase tracking-wide mb-1">
                Last change
              </p>
              <p
                className={`text-sm font-medium ${
                  delta > 0 ? 'text-emerald-700' : delta < 0 ? 'text-red-500' : 'text-slate-500'
                }`}
              >
                {delta > 0 ? `+${delta} pts` : delta < 0 ? `${delta} pts` : 'No change'}
              </p>
            </div>
          )}
        </div>

        <div className="mt-5">
          <Button variant="outline" size="sm" asChild>
            <Link href="/scheduled-scans">Manage all scans</Link>
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}

export function ScheduleSection({ url }: { url: string }) {
  const { data } = useScheduledScans();
  const create = useCreateScheduledScan();
  const { toast } = useToast();
  const [cadence, setCadence] = useState<Cadence>('weekly');
  const [emailNotify, setEmailNotify] = useState(true);
  const canEmail = useCanEmail();

  const existing = data?.scheduledScans.find((s) => s.url === url);
  if (existing) return <ActiveSchedule scan={existing} />;

  return (
    <Card className="mb-10 border-0 shadow-lg shadow-slate-200/50 rounded-xl overflow-hidden">
      <CardContent className="p-8 md:p-10">
        <h3 className="text-xl font-semibold text-slate-900 mb-1">Schedule recurring scans</h3>
        <p className="text-sm text-slate-500 mb-6">
          Automatically re-analyze this URL and track how your score changes over time.
        </p>
        <div className="flex flex-wrap gap-2 mb-5">
          {(['daily', 'weekly', 'monthly'] as const).map((c) => (
            <button
              key={c}
              type="button"
              onClick={() => setCadence(c)}
              className={`px-4 py-2 max-md:min-h-11 rounded-lg text-sm font-medium border-2 transition-colors capitalize ${
                cadence === c
                  ? 'border-blue-600 bg-blue-50 text-blue-700'
                  : 'border-slate-200 bg-white text-slate-600 hover:border-slate-300'
              }`}
            >
              {c}
            </button>
          ))}
        </div>
        {canEmail && (
          <div className="flex items-center gap-2 mb-6">
            <Switch id="ss-email" checked={emailNotify} onCheckedChange={setEmailNotify} />
            <label htmlFor="ss-email" className="text-sm text-slate-600 cursor-pointer">
              Email me when done
            </label>
          </div>
        )}
        <Button
          variant="outline"
          onClick={async () => {
            try {
              await create.mutateAsync({ url, cadence, emailNotify });
              toast({ title: 'Scheduled scan created' });
            } catch (err: any) {
              toast({
                title: 'Could not schedule this scan',
                description: describeScheduleError(err),
                variant: 'destructive',
              });
            }
          }}
          disabled={create.isPending}
        >
          {create.isPending ? 'Scheduling...' : 'Schedule'}
        </Button>
      </CardContent>
    </Card>
  );
}
