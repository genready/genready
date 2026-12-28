import { useState } from 'react';
import { Link } from 'wouter';
import { useAuth } from '../hooks/use-auth';
import { Header } from '@/components/header';
import { Footer } from '@/components/footer';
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

function UpgradeGate() {
  return (
    <div className="min-h-screen bg-slate-50 flex flex-col">
      <Header />
      <main className="flex-1 max-w-3xl mx-auto w-full px-4 py-8">
        <CloudOnly>
          <div className="text-center border border-dashed rounded-xl mt-12 p-8">
            <h2 className="text-lg font-semibold mb-2">Scheduled scans</h2>
            <p className="text-gray-500 mb-4">
              Set up recurring automated scans for your key pages. Available on paid plans.
            </p>
            <Button asChild>
              <Link href="/pricing">Upgrade to get scheduled scans</Link>
            </Button>
          </div>
        </CloudOnly>
      </main>
      <Footer />
    </div>
  );
}

export default function ScheduledScansPage() {
  const { user, isLoading: authLoading } = useAuth();
  const { data, isLoading } = useScheduledScans();
  const updateScan = useUpdateScheduledScan();
  const deleteScan = useDeleteScheduledScan();
  const { toast } = useToast();

  const [createOpen, setCreateOpen] = useState(false);
  const [historyFor, setHistoryFor] = useState<ScheduledScan | null>(null);

  if (authLoading) return null;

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
    <div className="min-h-screen bg-slate-50 flex flex-col">
      <Header />
      <main className="flex-1 max-w-3xl mx-auto w-full px-4 py-8">
        <div className="flex justify-between items-center mb-6">
          <h1 className="text-2xl font-semibold">Scheduled scans</h1>
          <Button onClick={() => setCreateOpen(true)}>Add scan</Button>
        </div>

        {isLoading && <p className="text-gray-500">Loading…</p>}

        {!isLoading && scans.length === 0 && (
          <div className="border border-dashed border-gray-300 rounded-xl p-8 text-center text-gray-500">
            No scheduled scans yet - add one to track your key pages automatically.
          </div>
        )}

        {scans.map((scan) => (
          <div
            key={scan.id}
            className="border rounded-lg p-4 mb-3 flex items-start justify-between gap-4 bg-white"
          >
            <div className="min-w-0 flex-1">
              <button
                className="text-sm font-medium text-blue-600 hover:underline truncate block max-w-full text-left"
                onClick={() => setHistoryFor(scan)}
                title={scan.url}
              >
                {scan.url}
              </button>
              <div className="flex items-center gap-3 mt-1 text-xs text-gray-500 flex-wrap">
                <Select
                  value={scan.cadence}
                  onValueChange={(value) => handleCadence(scan, value as Cadence)}
                >
                  <SelectTrigger
                    className="h-7 w-[6.5rem] text-xs"
                    aria-label={`How often to scan ${scan.url}`}
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="daily">Daily</SelectItem>
                    <SelectItem value="weekly">Weekly</SelectItem>
                    <SelectItem value="monthly">Monthly</SelectItem>
                  </SelectContent>
                </Select>
                <span>Last run: {relativeTime(scan.lastRunAt)}</span>
                <span>Next run: {relativeTime(scan.nextRunAt)}</span>
              </div>
            </div>
            <div className="flex items-center gap-3 shrink-0">
              <Switch
                checked={scan.enabled}
                onCheckedChange={() => handleToggle(scan)}
                aria-label={scan.enabled ? 'Disable scan' : 'Enable scan'}
              />
              <Button variant="ghost" size="sm" onClick={() => handleDelete(scan.id)}>
                Delete
              </Button>
            </div>
          </div>
        ))}

        {createOpen && <CreateModal onClose={() => setCreateOpen(false)} />}
        {historyFor && <HistoryDrawer scan={historyFor} onClose={() => setHistoryFor(null)} />}
      </main>
      <Footer />
    </div>
  );
}
