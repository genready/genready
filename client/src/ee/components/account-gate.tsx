import { useEffect, type ReactNode } from 'react';
import { useLocation } from 'wouter';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Loader2, PauseCircle } from 'lucide-react';
import { SEAT_SUSPENDED_MESSAGE, type AccountView } from '@shared/ee/agency';
import { ErrorNote } from './error-note';
import { Button } from '@/components/ui/button';
import { finishLogout, useAuth, useLogout } from '@/hooks/use-auth';
import { teamApi } from '../lib/api-team';

/** The signed-in app pages: a client user never sees them, a paused member sees the pause page. */
const APP_PREFIXES = [
  '/dashboard',
  '/domains',
  '/profile',
  '/settings',
  '/api-keys',
  '/connected-apps',
  '/scheduled-scans',
  '/clients',
] as const;
const CLIENT_PREFIX = '/client';

function isUnder(path: string, prefix: string): boolean {
  const p = path.toLowerCase();
  return p === prefix || p.startsWith(`${prefix}/`);
}
/** The public address of a site report: everyone with the link reads it. */
const SHARED_SITE_REPORT = /^\/domains\/[^/]+\/?$/i;
const isAppPath = (path: string) =>
  !SHARED_SITE_REPORT.test(path) && APP_PREFIXES.some((prefix) => isUnder(path, prefix));

/** Where the account must go from this path, or null to stay. */
function redirectFor(account: AccountView | null, path: string): string | null {
  if (!account) return null;
  if (account.role === 'client') return isAppPath(path) ? CLIENT_PREFIX : null;
  return isUnder(path, CLIENT_PREFIX) ? '/dashboard' : null;
}

function SeatPaused() {
  const queryClient = useQueryClient();
  const logout = useLogout();
  const leave = useMutation({
    mutationFn: teamApi.leave,
    // The server clears the session cookie, so the next page is signed out.
    onSuccess: () => finishLogout(queryClient),
  });

  return (
    <main className="flex min-h-screen items-center justify-center bg-slate-50 p-4">
      <section
        aria-labelledby="seat-paused-heading"
        className="w-full max-w-md rounded-xl border border-amber-200 bg-white p-6 shadow-lg shadow-slate-200/50 sm:p-8"
      >
        <div className="mb-4 flex h-11 w-11 items-center justify-center rounded-full bg-amber-100">
          <PauseCircle className="h-5 w-5 text-amber-700" aria-hidden />
        </div>
        <h1 id="seat-paused-heading" className="text-xl font-semibold text-slate-900">
          Your seat is paused
        </h1>
        <p className="mt-2 text-slate-600" data-testid="seat-paused-text">
          {SEAT_SUSPENDED_MESSAGE}
        </p>
        {leave.isError && (
          <ErrorNote className="mt-4">
            {leave.error instanceof Error ? leave.error.message : 'You are still in the team.'}
          </ErrorNote>
        )}
        <div className="mt-6 flex flex-col gap-2 sm:flex-row">
          <Button
            variant="outline"
            className="sm:flex-1"
            disabled={leave.isPending}
            onClick={() => leave.mutate()}
          >
            {leave.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden />}
            Leave the team
          </Button>
          <Button className="sm:flex-1" onClick={() => logout.mutate()} disabled={logout.isPending}>
            Sign out
          </Button>
        </div>
      </section>
    </main>
  );
}

/**
 * Keeps each role on its own pages. Effects only: nothing here touches the
 * browser during render, so the server renders the children as they are.
 */
export function AccountGate({ children }: { children: ReactNode }) {
  const [location, navigate] = useLocation();
  const { account } = useAuth();
  const target = redirectFor(account, location);

  useEffect(() => {
    if (target) navigate(target, { replace: true });
  }, [target, navigate]);

  if (target) return null;
  if (account?.role === 'member' && account.off && isAppPath(location)) return <SeatPaused />;
  return <>{children}</>;
}
