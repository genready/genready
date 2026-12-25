import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { apiRequest } from '@/lib/queryClient';
import { ownText } from '@shared/planSentences';
import { AuthGuard } from '@/components/auth-guard';
import { Header } from '@/components/header';
import { Footer } from '@/components/footer';
import { ProfileLayout } from '@/components/profile-layout';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { useToast } from '@/hooks/use-toast';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog';
import { Plug, Unplug, ShieldCheck } from 'lucide-react';

interface Connection {
  grantId: string;
  clientId: string;
  clientName: string | null;
  scopes: string[];
  connectedAt: string;
  lastUsedAt: string | null;
}

/** What each scope lets an application do, in a person's words. */
const SCOPE_LABELS: Record<string, string> = {
  analyze: 'Run page scans',
  'report:read': 'Read reports',
  'report:list': 'List reports',
  'domain:read': 'Read site data',
  'site:analyze': 'Scan whole sites',
  'content:write': 'Make content plans',
};

function scopeLabel(scope: string): string {
  if (scope === 'usage:read') return ownText('See plan and credits', 'See usage');
  return SCOPE_LABELS[scope] ?? scope;
}

function formatDate(value: string | null): string {
  if (!value) return 'never';
  return new Date(value).toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
}

function ConnectionCard({
  connection,
  onRevoke,
  revoking,
}: {
  connection: Connection;
  onRevoke: (grantId: string) => void;
  revoking: boolean;
}) {
  const name = connection.clientName || 'Unnamed application';

  return (
    <div className="border border-slate-200 rounded-xl p-5">
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <h3 className="font-semibold text-slate-900">{name}</h3>
          {/* The client's own URL, shown as text rather than a link: it is
              somebody else's address and we do not vouch for it. */}
          <p className="text-xs text-slate-500 font-mono break-all mt-0.5">{connection.clientId}</p>
        </div>

        <AlertDialog>
          <AlertDialogTrigger asChild>
            <Button variant="outline" size="sm" disabled={revoking} className="shrink-0">
              <Unplug className="h-4 w-4 mr-1.5" />
              Disconnect
            </Button>
          </AlertDialogTrigger>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Disconnect {name}?</AlertDialogTitle>
              <AlertDialogDescription>
                It loses access straight away and will need your approval again to reconnect. Any
                scans it already ran are unaffected.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>Keep it</AlertDialogCancel>
              <AlertDialogAction onClick={() => onRevoke(connection.grantId)}>
                Disconnect
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </div>

      <div className="flex flex-wrap gap-1.5 mt-4">
        {connection.scopes.map((scope) => (
          <Badge key={scope} variant="secondary" className="font-normal">
            {scopeLabel(scope)}
          </Badge>
        ))}
      </div>

      <p className="text-xs text-slate-500 mt-4">
        Connected {formatDate(connection.connectedAt)} · Last used{' '}
        {formatDate(connection.lastUsedAt)}
      </p>
    </div>
  );
}

export default function ConnectedApps() {
  const { toast } = useToast();
  const queryClient = useQueryClient();

  const { data, isLoading } = useQuery<{ connections: Connection[] }>({
    queryKey: ['/api/oauth/connections'],
  });

  const revoke = useMutation({
    mutationFn: async (grantId: string) => {
      await apiRequest(`/api/oauth/connections/${grantId}`, 'DELETE');
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['/api/oauth/connections'] });
      toast({ title: 'Disconnected', description: 'That application no longer has access.' });
    },
    onError: () => {
      toast({
        title: 'Could not disconnect',
        description: 'Something went wrong. Try again in a moment.',
        variant: 'destructive',
      });
    },
  });

  const connections = data?.connections ?? [];

  return (
    <AuthGuard>
      <div className="min-h-screen flex flex-col bg-slate-50">
        <Header />
        <ProfileLayout>
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Plug className="h-5 w-5 text-blue-600" />
                Connected applications
              </CardTitle>
              <CardDescription>
                Applications you have allowed to use GenReady on your behalf. Disconnecting one
                takes effect immediately.
              </CardDescription>
            </CardHeader>
            <CardContent>
              {isLoading ? (
                <p className="text-sm text-slate-500">Loading...</p>
              ) : connections.length === 0 ? (
                <div className="text-center py-10">
                  <ShieldCheck className="h-8 w-8 text-slate-300 mx-auto mb-3" />
                  <p className="text-slate-600 font-medium">Nothing is connected</p>
                  <p className="text-sm text-slate-500 mt-1 max-w-md mx-auto">
                    When you connect GenReady to a tool like an AI assistant, it will appear here
                    and you can withdraw its access at any time.
                  </p>
                </div>
              ) : (
                <div className="space-y-4">
                  {connections.map((connection) => (
                    <ConnectionCard
                      key={connection.grantId}
                      connection={connection}
                      onRevoke={(grantId) => revoke.mutate(grantId)}
                      revoking={revoke.isPending}
                    />
                  ))}
                </div>
              )}
            </CardContent>
          </Card>
        </ProfileLayout>
        <Footer />
      </div>
    </AuthGuard>
  );
}
