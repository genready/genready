import { useState } from 'react';
import { Link } from 'wouter';
import { useAuth } from '../hooks/use-auth';
import { AppPage } from '@/components/app-page';
import { LoadError } from '@/components/load-error';
import { Card } from '@/components/ui/card';
import {
  useScheduledScans,
  useCreateScheduledScan,
  useUpdateScheduledScan,
  useDeleteScheduledScan,
  useScheduledScanHistory,
} from '../hooks/use-scheduled-scans';
import { appReportPath } from '@/lib/app-paths';
import { describeScheduleError } from '@/lib/schedule-errors';
import { useToast } from '../hooks/use-toast';
import { useCanEmail } from '../hooks/use-can-email';
import type { ScheduledScan } from '../lib/api-scheduled-scans';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from '@/components/ui/dialog';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { CloudOnly } from '@/components/cloud-only';

type Cadence = 'daily' | 'weekly' | 'monthly';

function relativeTime(dateStr: string | null): string {
  if (!dateStr) return 'Never';
  const diff = new Date(dateStr).getTime() - Date.now();
  const abs = Math.abs(diff);
  const isPast = diff < 0;
  if (abs < 60_000) return isPast ? 'just now' : 'in less than a minute';
  if (abs < 3_600_000) {
    const m = Math.round(abs / 60_000);
    return isPast ? `${m}m ago` : `in ${m}m`;
  }
  if (abs < 86_400_000) {
    const h = Math.round(abs / 3_600_000);
    return isPast ? `${h}h ago` : `in ${h}h`;
  }
  const d = Math.round(abs / 86_400_000);
  return isPast ? `${d}d ago` : `in ${d}d`;
}

function HistoryDrawer({ scan, onClose }: { scan: ScheduledScan; onClose: () => void }) {
  const { data } = useScheduledScanHistory(scan.id);
  const reports = data?.reports ?? [];

  return (
    <Dialog open onOpenChange={onClose}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle className="text-sm font-medium break-all">{scan.url}</DialogTitle>
        </DialogHeader>
        <div className="max-h-80 overflow-y-auto space-y-2">
          {reports.length === 0 && <p className="text-sm text-gray-500">No reports yet.</p>}
          {reports.map((r) => (
            <div key={r.id} className="flex justify-between items-center text-sm border-b py-2">
              <Link href={appReportPath(r.id)} className="text-blue-600 hover:underline">
                {new Date(r.createdAt).toLocaleDateString()}
              </Link>
              <span className="font-medium">
                {r.finalScores?.overall != null ? Math.round(r.finalScores.overall) : '-'}
              </span>
            </div>
          ))}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Close
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function CreateModal({ onClose }: { onClose: () => void }) {
  const [url, setUrl] = useState('');
  const [cadence, setCadence] = useState<Cadence>('weekly');
  const [emailNotify, setEmailNotify] = useState(true);
  const canEmail = useCanEmail();
  const create = useCreateScheduledScan();
  const { toast } = useToast();

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    try {
      await create.mutateAsync({ url, cadence, emailNotify });
      toast({ title: 'Scheduled scan created' });
      onClose();
    } catch (err: any) {
      toast({
        title: 'Could not schedule this scan',
        description: describeScheduleError(err),
        variant: 'destructive',
      });
    }
  }

  return (
    <Dialog open onOpenChange={onClose}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Add scheduled scan</DialogTitle>
        </DialogHeader>
        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <Label htmlFor="url">URL</Label>
            <Input
              id="url"
              type="url"
              placeholder="https://example.com/page"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              required
            />
          </div>
          <div>
            <Label>Cadence</Label>
            <Select value={cadence} onValueChange={(v) => setCadence(v as Cadence)}>
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="daily">Daily</SelectItem>
                <SelectItem value="weekly">Weekly</SelectItem>
                <SelectItem value="monthly">Monthly</SelectItem>
              </SelectContent>
            </Select>
          </div>
          {canEmail && (
            <div className="flex items-center gap-2">
              <Switch id="emailNotify" checked={emailNotify} onCheckedChange={setEmailNotify} />
              <Label htmlFor="emailNotify">Email me when done</Label>
            </div>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={create.isPending}>
              {create.isPending ? 'Creating…' : 'Create'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

const INTRO = 'GenReady scans these pages again by itself.';

function UpgradeGate() {
  return (
    <AppPage title="Schedules" intro={INTRO}>
      <CloudOnly>
        <Card className="px-4 py-10 text-center">
          <p className="mx-auto mb-4 max-w-md text-slate-600">
            Set up recurring automated scans for your key pages. Available on paid plans.
          </p>
          <Button asChild>
            <Link href="/pricing">Upgrade to get scheduled scans</Link>
          </Button>
        </Card>
      </CloudOnly>
    </AppPage>
  );
}

export default function ScheduledScansPage() {
  const { user } = useAuth();
  const { data, isLoading, isError, refetch } = useScheduledScans();
  const updateScan = useUpdateScheduledScan();
  const deleteScan = useDeleteScheduledScan();
  const { toast } = useToast();

  const [createOpen, setCreateOpen] = useState(false);
  const [historyFor, setHistoryFor] = useState<ScheduledScan | null>(null);

  const plan = user?.plan ?? 'free';
  if (plan === 'free') return <UpgradeGate />;

  const scans = data?.scheduledScans ?? [];

  async function handleToggle(scan: ScheduledScan) {
    try {
      await updateScan.mutateAsync({ id: scan.id, enabled: !scan.enabled });
    } catch {
      toast({ title: 'Failed to update', variant: 'destructive' });
    }
  }

  async function handleCadence(scan: ScheduledScan, cadence: Cadence) {
    if (cadence === scan.cadence) return;
    try {
      await updateScan.mutateAsync({ id: scan.id, cadence });
      toast({ title: `Now runs ${cadence}` });
    } catch {
      toast({ title: 'Failed to update', variant: 'destructive' });
    }
  }

  async function handleDelete(id: string) {
    if (!confirm('Delete this scheduled scan?')) return;
    try {
      await deleteScan.mutateAsync(id);
      toast({ title: 'Deleted' });
    } catch {
      toast({ title: 'Failed to delete', variant: 'destructive' });
    }
  }

  return (
    <AppPage
      title="Schedules"
      intro={INTRO}
      action={<Button onClick={() => setCreateOpen(true)}>Add scan</Button>}
    >
      {isLoading && (
        <p role="status" className="text-slate-600">
          Loading...
        </p>
      )}
      {isError && !data && (
        <LoadError onRetry={() => void refetch()}>We could not load your schedules.</LoadError>
      )}
      {data && scans.length === 0 && (
        <div className="rounded-xl border border-dashed border-slate-300 px-4 py-8 text-center">
          <p className="font-semibold text-slate-900">No schedules yet</p>
          <p className="mt-1 text-sm text-slate-600">Add one to follow an important page.</p>
        </div>
      )}
      {scans.length > 0 && (
        <ul className="divide-y divide-slate-100 rounded-xl border border-slate-200 bg-white">
          {scans.map((scan) => (
            <ScheduleRow
              key={scan.id}
              scan={scan}
              onHistory={() => setHistoryFor(scan)}
              onToggle={() => void handleToggle(scan)}
              onCadence={(cadence) => void handleCadence(scan, cadence)}
              onDelete={() => void handleDelete(scan.id)}
            />
          ))}
        </ul>
      )}

      {createOpen && <CreateModal onClose={() => setCreateOpen(false)} />}
      {historyFor && <HistoryDrawer scan={historyFor} onClose={() => setHistoryFor(null)} />}
    </AppPage>
  );
}

interface ScheduleRowProps {
  scan: ScheduledScan;
  onHistory: () => void;
  onToggle: () => void;
  onCadence: (cadence: Cadence) => void;
  onDelete: () => void;
}

function ScheduleRow({ scan, onHistory, onToggle, onCadence, onDelete }: ScheduleRowProps) {
  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3">
      <div className="min-w-0 flex-1 basis-60">
        <button
          type="button"
          className="block min-h-11 max-w-full truncate rounded text-left font-medium text-link hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring md:min-h-0"
          onClick={onHistory}
          title={scan.url}
        >
          {scan.url}
        </button>
        <p className="flex flex-wrap gap-x-4 text-sm text-slate-600">
          <span>Last run: {relativeTime(scan.lastRunAt)}</span>
          <span>Next run: {relativeTime(scan.nextRunAt)}</span>
        </p>
      </div>
      <div className="flex items-center gap-3">
        <Select value={scan.cadence} onValueChange={(value) => onCadence(value as Cadence)}>
          <SelectTrigger className="h-11 w-28 md:h-9" aria-label={`How often to scan ${scan.url}`}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="daily">Daily</SelectItem>
            <SelectItem value="weekly">Weekly</SelectItem>
            <SelectItem value="monthly">Monthly</SelectItem>
          </SelectContent>
        </Select>
        <Switch checked={scan.enabled} onCheckedChange={onToggle} aria-label={`Scan ${scan.url}`} />
        <Button
          variant="ghost"
          size="sm"
          className="h-11 md:h-9"
          aria-label={`Delete the schedule of ${scan.url}`}
          onClick={onDelete}
        >
          Delete
        </Button>
      </div>
    </li>
  );
}
