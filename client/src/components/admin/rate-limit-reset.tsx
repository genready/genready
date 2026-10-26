import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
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
import { RotateCcw, Search } from 'lucide-react';
import {
  adminRateLimitsApi,
  describeRateLimitResetFailure,
  formatRateLimitConfirmation,
  formatRateLimitUsage,
  type AdminRateLimit,
} from '@/lib/api-admin-rate-limits';

const QUERY_KEY = 'admin-rate-limits';

export function RateLimitReset() {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [draft, setDraft] = useState('');
  const [search, setSearch] = useState('');
  const [confirmLimit, setConfirmLimit] = useState<AdminRateLimit | null>(null);

  const { data, isLoading, error } = useQuery({
    queryKey: [QUERY_KEY, search],
    queryFn: () => adminRateLimitsApi.list(search),
  });

  const resetMutation = useMutation({
    mutationFn: (key: string) => adminRateLimitsApi.reset(key),
    onSuccess: (_result, key) => {
      const limit = data?.limits.find((l) => l.key === key);
      toast({
        description: limit ? `Reset "${limit.label}" for ${limit.subject}.` : 'Counter reset.',
      });
    },
    onError: (err) => {
      const failure = describeRateLimitResetFailure(err);
      toast({
        variant: failure.alreadyGone ? 'default' : 'destructive',
        description: failure.message,
      });
    },
    onSettled: () => {
      setConfirmLimit(null);
      queryClient.invalidateQueries({ queryKey: [QUERY_KEY] });
    },
  });

  const onSearch = (event: FormEvent) => {
    event.preventDefault();
    setSearch(draft.trim());
  };

  const limits = data?.limits ?? [];

  return (
    <Card>
      <CardHeader>
        <CardTitle>Rate Limits</CardTitle>
        <CardDescription>
          Active counters from the shared rate-limit table. Reset one to let a site, an IP address
          or a user continue now. Search for a site host such as example.com to find its WordPress
          free scans.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <form onSubmit={onSearch} className="flex flex-wrap gap-2">
          <Input
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder="Site, IP address or user ID"
            aria-label="Search rate limits"
            maxLength={255}
            className="max-w-sm"
          />
          <Button type="submit" variant="outline">
            <Search className="w-4 h-4 mr-2" />
            Search
          </Button>
          {search && (
            <Button
              type="button"
              variant="ghost"
              onClick={() => {
                setDraft('');
                setSearch('');
              }}
            >
              Show all
            </Button>
          )}
        </form>

        {isLoading && <div className="text-center py-8 text-slate-500">Loading counters...</div>}
        {error != null && (
          <div className="text-center py-8 text-red-600">Failed to load the counters.</div>
        )}

        {!isLoading && error == null && limits.length === 0 && (
          <div className="text-center py-8 text-slate-500">
            {search ? `No active counters match "${search}".` : 'No active counters.'}
          </div>
        )}

        {data?.truncated && (
          <p className="text-sm text-slate-500">
            The list shows the newest 200 counters. Search to find a specific one.
          </p>
        )}

        {limits.length > 0 && (
          <div className="border rounded-lg overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 border-b">
                <tr>
                  <th className="text-left p-3 font-medium">Counter</th>
                  <th className="text-left p-3 font-medium">For</th>
                  <th className="text-left p-3 font-medium">Used</th>
                  <th className="text-left p-3 font-medium">Window ends</th>
                  <th className="text-left p-3 font-medium">Actions</th>
                </tr>
              </thead>
              <tbody>
                {limits.map((l) => (
                  <tr key={l.key} className="border-b last:border-0">
                    <td className="p-3 font-medium">{l.label}</td>
                    <td className="p-3 font-mono text-xs text-slate-600 break-all">{l.subject}</td>
                    <td className="p-3">
                      <Badge variant={l.usedUp ? 'destructive' : 'outline'}>
                        {formatRateLimitUsage(l)}
                      </Badge>
                    </td>
                    <td className="p-3 text-slate-600">{new Date(l.resetAt).toLocaleString()}</td>
                    <td className="p-3">
                      <Button size="sm" variant="outline" onClick={() => setConfirmLimit(l)}>
                        <RotateCcw className="w-4 h-4 mr-2" />
                        Reset
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </CardContent>

      <AlertDialog
        open={confirmLimit !== null}
        onOpenChange={(open) => !open && setConfirmLimit(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Reset this counter?</AlertDialogTitle>
            <AlertDialogDescription>
              {confirmLimit && formatRateLimitConfirmation(confirmLimit)}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={resetMutation.isPending}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              disabled={resetMutation.isPending}
              onClick={() => confirmLimit && resetMutation.mutate(confirmLimit.key)}
            >
              {resetMutation.isPending ? 'Resetting...' : 'Reset counter'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  );
}
