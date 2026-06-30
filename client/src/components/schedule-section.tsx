import { useState } from 'react';
import { Link } from 'wouter';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { useScheduledScans, useCreateScheduledScan } from '@/hooks/use-scheduled-scans';
import { useToast } from '@/hooks/use-toast';

type Cadence = 'daily' | 'weekly' | 'monthly';

export function ScheduleSection({ url }: { url: string }) {
  const { data } = useScheduledScans();
  const create = useCreateScheduledScan();
  const { toast } = useToast();
  const [cadence, setCadence] = useState<Cadence>('weekly');
  const [emailNotify, setEmailNotify] = useState(true);

  const existing = data?.scheduledScans.find((s) => s.url === url);

  if (existing) {
    return (
      <Card className="mb-10 border-0 shadow-lg shadow-slate-200/50 rounded-2xl overflow-hidden">
        <CardContent className="p-8 md:p-10">
          <div className="flex items-center justify-between gap-4">
            <div>
              <h3 className="text-xl font-semibold text-slate-900">Recurring Scans</h3>
              <p className="text-sm text-slate-500 mt-1">
                This URL is scanned {existing.cadence} -{' '}
                <span className={existing.enabled ? 'text-emerald-600' : 'text-slate-400'}>
                  {existing.enabled ? 'active' : 'paused'}
                </span>
              </p>
            </div>
            <Link href="/scheduled-scans">
              <Button variant="outline" size="sm">
                Manage
              </Button>
            </Link>
          </div>
        </CardContent>
      </Card>
    );
  }

  return (
    <Card className="mb-10 border-0 shadow-lg shadow-slate-200/50 rounded-2xl overflow-hidden">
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
              className={`px-4 py-2 rounded-lg text-sm font-medium border-2 transition-colors capitalize ${
                cadence === c
                  ? 'border-indigo-600 bg-indigo-50 text-indigo-700'
                  : 'border-slate-200 bg-white text-slate-600 hover:border-slate-300'
              }`}
            >
              {c}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-2 mb-6">
          <Switch id="ss-email" checked={emailNotify} onCheckedChange={setEmailNotify} />
          <label htmlFor="ss-email" className="text-sm text-slate-600 cursor-pointer">
            Email me when done
          </label>
        </div>
        <Button
          onClick={async () => {
            try {
              await create.mutateAsync({ url, cadence, emailNotify });
              toast({ title: 'Scheduled scan created' });
            } catch (err: any) {
              toast({
                title: 'Error',
                description: err?.message ?? 'Failed to schedule',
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
