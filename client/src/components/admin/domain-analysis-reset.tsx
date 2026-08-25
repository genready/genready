import { Fragment, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { useToast } from '@/hooks/use-toast';
import { RotateCcw, AlertTriangle } from 'lucide-react';
import {
  adminDomainsApi,
  formatResetConfirmationCopy,
  formatResetResultCopy,
  classifyResetFailure,
  type AdminDomainSummary,
} from '@/lib/api-admin-domains';

const STATUS_BADGE_VARIANT: Record<string, 'default' | 'secondary' | 'destructive' | 'outline'> = {
  complete: 'default',
  failed: 'destructive',
  discovering: 'secondary',
  analyzing: 'secondary',
  paused: 'outline',
  awaiting_curation: 'outline',
  queued: 'outline',
};

function statusBadge(status: string | null) {
  if (!status) return <span className="text-slate-400">-</span>;
  return <Badge variant={STATUS_BADGE_VARIANT[status] ?? 'outline'}>{status}</Badge>;
}

function formatDate(iso: string | null): string {
  if (!iso) return '-';
  return new Date(iso).toLocaleString();
}

export function DomainAnalysisReset() {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [confirmDomain, setConfirmDomain] = useState<AdminDomainSummary | null>(null);
  const [refusals, setRefusals] = useState<Record<string, string>>({});

  const { data, isLoading, error } = useQuery({
    queryKey: ['admin-domains'],
    queryFn: () => adminDomainsApi.list(),
  });

  const resetMutation = useMutation({
    mutationFn: (id: string) => adminDomainsApi.resetAnalyses(id),
    onSuccess: (result, id) => {
      setRefusals((prev) => {
        const next = { ...prev };
        delete next[id];
        return next;
      });
      toast({ description: formatResetResultCopy(result) });
      queryClient.invalidateQueries({ queryKey: ['admin-domains'] });
    },
    onError: (err, id) => {
      const failure = classifyResetFailure(err);
      if (failure.reason === 'analysis_in_progress') {
        setRefusals((prev) => ({ ...prev, [id]: failure.message }));
      } else {
        toast({ variant: 'destructive', description: failure.message });
      }
    },
    onSettled: () => {
      setConfirmDomain(null);
    },
  });

  const domains = data?.domains ?? [];

  return (
    <Card>
      <CardHeader>
        <CardTitle>Domain Analysis Reset</CardTitle>
        <CardDescription>
          Wipe a domain's site-analysis history so a fresh section-based run can be started and
          tested end to end. This also clears the weekly/monthly frequency limit for that domain,
          since the limit is derived from the analysis rows being deleted.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {isLoading && <div className="text-center py-8 text-slate-500">Loading domains...</div>}
        {error != null && (
          <div className="text-center py-8 text-red-600">Failed to load domains.</div>
        )}

        {!isLoading && error == null && domains.length === 0 && (
          <div className="text-center py-8 text-slate-500">No domains found.</div>
        )}

        {domains.length > 0 && (
          <div className="border rounded-lg overflow-hidden">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 border-b">
                <tr>
                  <th className="text-left p-3 font-medium">Hostname</th>
                  <th className="text-left p-3 font-medium">Owner</th>
                  <th className="text-left p-3 font-medium">Verification</th>
                  <th className="text-left p-3 font-medium">Analyses</th>
                  <th className="text-left p-3 font-medium">Latest Status</th>
                  <th className="text-left p-3 font-medium">Latest Run</th>
                  <th className="text-left p-3 font-medium">Actions</th>
                </tr>
              </thead>
              <tbody>
                {domains.map((d) => (
                  <Fragment key={d.id}>
                    <tr className="border-b last:border-0">
                      <td className="p-3 font-medium">{d.hostname}</td>
                      <td className="p-3 text-slate-600">{d.ownerEmail}</td>
                      <td className="p-3">
                        <Badge
                          variant={d.verificationStatus === 'verified' ? 'default' : 'outline'}
                        >
                          {d.verificationStatus}
                        </Badge>
                      </td>
                      <td className="p-3">{d.analysisCount}</td>
                      <td className="p-3">{statusBadge(d.latestAnalysisStatus)}</td>
                      <td className="p-3 text-slate-600">
                        {formatDate(d.latestAnalysisCreatedAt)}
                      </td>
                      <td className="p-3">
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={d.analysisCount === 0}
                          onClick={() => setConfirmDomain(d)}
                        >
                          <RotateCcw className="w-4 h-4 mr-2" />
                          Reset
                        </Button>
                      </td>
                    </tr>
                    {refusals[d.id] && (
                      <tr className="border-b last:border-0 bg-amber-50">
                        <td colSpan={7} className="p-3">
                          <div className="flex items-start gap-2 text-amber-800">
                            <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />
                            <span>{refusals[d.id]}</span>
                          </div>
                        </td>
                      </tr>
                    )}
                  </Fragment>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </CardContent>

      <AlertDialog
        open={confirmDomain !== null}
        onOpenChange={(open) => !open && setConfirmDomain(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              Reset analysis history for {confirmDomain?.hostname}?
            </AlertDialogTitle>
            <AlertDialogDescription>
              {confirmDomain && formatResetConfirmationCopy(confirmDomain)}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={resetMutation.isPending}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              disabled={resetMutation.isPending}
              onClick={() => confirmDomain && resetMutation.mutate(confirmDomain.id)}
            >
              {resetMutation.isPending ? 'Resetting...' : 'Reset analyses'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  );
}
