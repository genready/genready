import { useState, type CSSProperties, type FormEvent, type ReactNode } from 'react';
import { Link } from 'wouter';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronDown, KeyRound, Loader2, LogOut, UserMinus } from 'lucide-react';
import { AuthGuard } from '@/components/auth-guard';
import { Button } from '@/components/ui/button';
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
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { finishLogout, useAuth, useLogout } from '@/hooks/use-auth';
import { useToast } from '@/hooks/use-toast';
import { apiRequest } from '@/lib/queryClient';
import { teamApi } from '../lib/api-team';
import { messageOf, PORTAL_HEADER_KEY, portalApi, type PortalHeader } from '../lib/api-clients';
import { ErrorNote } from './error-note';

/** The title of the portal when the agency has no brand name and no logo. */
const PORTAL_TITLE = 'Client portal';
const FALLBACK_ACCENT = '#0f172a';
const HEX_COLOR = /^#[0-9a-fA-F]{6}$/;

/** The accent of the agency. The server checks it too: a bad value never reaches a style. */
export function accentOf(header: PortalHeader): string {
  return HEX_COLOR.test(header.agency.accent) ? header.agency.accent : FALLBACK_ACCENT;
}

function ChangePasswordDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { toast } = useToast();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [again, setAgain] = useState('');
  const [error, setError] = useState<string | null>(null);

  const close = () => {
    setCurrent('');
    setNext('');
    setAgain('');
    setError(null);
    onClose();
  };

  const change = useMutation({
    mutationFn: async () => {
      await apiRequest('/api/profile/change-password', 'POST', {
        currentPassword: current,
        newPassword: next,
      });
    },
    onSuccess: () => {
      toast({ title: 'Password changed', description: 'Your other devices are signed out.' });
      close();
    },
    onError: (err: unknown) => setError(messageOf(err, 'We could not change the password.')),
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (next !== again) {
      setError('The new passwords do not match.');
      return;
    }
    setError(null);
    change.mutate();
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !o && close()}>
      <DialogContent className="sm:max-w-md">
        <form onSubmit={submit} className="space-y-4">
          <DialogHeader>
            <DialogTitle>Change password</DialogTitle>
            <DialogDescription>
              Use 8 or more characters with an uppercase letter, a lowercase letter, a number and a
              special character.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5">
            <Label htmlFor="portal-current-password">Current password</Label>
            <Input
              id="portal-current-password"
              type="password"
              autoComplete="current-password"
              value={current}
              onChange={(e) => setCurrent(e.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="portal-new-password">New password</Label>
            <Input
              id="portal-new-password"
              type="password"
              autoComplete="new-password"
              value={next}
              onChange={(e) => setNext(e.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="portal-repeat-password">Repeat the new password</Label>
            <Input
              id="portal-repeat-password"
              type="password"
              autoComplete="new-password"
              value={again}
              onChange={(e) => setAgain(e.target.value)}
            />
          </div>
          {error && <ErrorNote>{error}</ErrorNote>}
          <DialogFooter className="gap-2 sm:gap-0">
            <Button type="button" variant="outline" onClick={close}>
              Cancel
            </Button>
            <Button type="submit" disabled={change.isPending || !current || !next || !again}>
              {change.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden />}
              Change password
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function LeaveDialog({
  open,
  clientName,
  onClose,
}: {
  open: boolean;
  clientName: string;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const leave = useMutation({
    mutationFn: teamApi.leave,
    // The server clears the session cookie, so the next page is signed out.
    onSuccess: () => finishLogout(queryClient),
    onError: (err: unknown) => setError(messageOf(err, 'We could not do this. Try again.')),
  });

  return (
    <AlertDialog open={open} onOpenChange={(o) => !o && onClose()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Leave the client portal?</AlertDialogTitle>
          <AlertDialogDescription>
            You lose access to the reports of {clientName || 'this client'}. The agency can invite
            you again.
          </AlertDialogDescription>
        </AlertDialogHeader>
        {error && <ErrorNote>{error}</ErrorNote>}
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction
            onClick={(e) => {
              e.preventDefault();
              setError(null);
              leave.mutate();
            }}
          >
            Leave
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

function AccountMenu({ clientName }: { clientName: string }) {
  const { user } = useAuth();
  const logout = useLogout();
  const [dialog, setDialog] = useState<'password' | 'leave' | null>(null);
  // An account that signed up with Google has no password to change.
  const canChangePassword = user?.hasPassword !== false;

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            variant="ghost"
            size="sm"
            className="gap-1.5 text-slate-700"
            data-testid="portal-account-menu"
          >
            <span className="max-w-[9rem] truncate sm:max-w-[16rem]">
              {user?.name || user?.email || 'Account'}
            </span>
            <ChevronDown className="h-4 w-4" aria-hidden />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-56">
          {canChangePassword && (
            <DropdownMenuItem className="cursor-pointer" onSelect={() => setDialog('password')}>
              <KeyRound className="mr-2 h-4 w-4" aria-hidden />
              Change password
            </DropdownMenuItem>
          )}
          <DropdownMenuItem className="cursor-pointer" onSelect={() => setDialog('leave')}>
            <UserMinus className="mr-2 h-4 w-4" aria-hidden />
            Leave
          </DropdownMenuItem>
          <DropdownMenuItem
            className="cursor-pointer"
            disabled={logout.isPending}
            onSelect={() => logout.mutate()}
          >
            <LogOut className="mr-2 h-4 w-4" aria-hidden />
            Sign out
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <ChangePasswordDialog open={dialog === 'password'} onClose={() => setDialog(null)} />
      <LeaveDialog
        open={dialog === 'leave'}
        clientName={clientName}
        onClose={() => setDialog(null)}
      />
    </>
  );
}

/**
 * The frame of every client portal page. It is the page of the agency: the
 * agency logo or name, its accent and the name of the client. GenReady shows in
 * the footer only. It has no GenReady nav, no plan text and no upsell, and it
 * mounts none of the app header, so no app query runs here (a client login gets
 * 403 on those routes).
 */
export function ClientShell({ header, children }: { header: PortalHeader; children: ReactNode }) {
  const { agency, clientName } = header;
  const style = { '--portal-accent': accentOf(header) } as CSSProperties;

  return (
    <div className="flex min-h-screen flex-col bg-white text-slate-900" style={style}>
      <div className="h-1.5 bg-[var(--portal-accent)]" aria-hidden />
      <header className="border-b border-slate-200">
        <div className="mx-auto flex h-16 max-w-5xl items-center justify-between gap-4 px-4 sm:px-6">
          <Link
            href="/client"
            className="flex min-w-0 items-center rounded text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-900 focus-visible:ring-offset-2"
            data-testid="portal-home-link"
          >
            {agency.logo ? (
              <img
                src={agency.logo}
                alt={agency.label || PORTAL_TITLE}
                className="h-9 max-w-[10rem] object-contain"
              />
            ) : (
              <span className="truncate text-lg font-semibold tracking-tight">
                {agency.label || PORTAL_TITLE}
              </span>
            )}
          </Link>
          <AccountMenu clientName={clientName} />
        </div>
      </header>
      <main className="mx-auto w-full max-w-5xl flex-1 px-4 py-10 sm:px-6 sm:py-14">
        {children}
      </main>
      <footer className="border-t border-slate-200">
        <p className="mx-auto max-w-5xl px-4 py-6 text-sm text-slate-500 sm:px-6">
          Powered by GenReady
        </p>
      </footer>
    </div>
  );
}

function CenteredMessage({ children }: { children: ReactNode }) {
  return (
    <main className="flex min-h-screen items-center justify-center bg-slate-50 p-4">
      <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 sm:p-8">
        {children}
      </div>
    </main>
  );
}

function LoadedFrame({ children }: { children: ReactNode }) {
  const logout = useLogout();
  const { data, error, isLoading } = useQuery({
    queryKey: PORTAL_HEADER_KEY,
    queryFn: portalApi.header,
    retry: false,
    staleTime: 60_000,
  });

  let body: ReactNode;
  if (isLoading) {
    body = (
      <div className="flex min-h-screen items-center justify-center">
        <Loader2
          className="h-6 w-6 animate-spin text-slate-400"
          aria-label="Loading your reports"
        />
      </div>
    );
  } else if (error || !data) {
    body = (
      <CenteredMessage>
        <h1 className="text-lg font-semibold text-slate-900">The reports did not load</h1>
        <p className="mt-2 text-slate-600">
          {messageOf(error, 'We could not load your reports. Try again in a moment.')}
        </p>
        <Button className="mt-5" variant="outline" onClick={() => logout.mutate()}>
          Sign out
        </Button>
      </CenteredMessage>
    );
  } else {
    body = <ClientShell header={data.header}>{children}</ClientShell>;
  }
  return <>{body}</>;
}

/**
 * Signs the user in, loads the agency header and puts the page inside the shell.
 * A portal that is off shows the message of the server and a way out.
 */
export function ClientFrame({ children }: { children: ReactNode }) {
  return (
    <AuthGuard>
      <LoadedFrame>{children}</LoadedFrame>
    </AuthGuard>
  );
}
