/**
 * Google Search Console connections on the domains page: Connect, the list
 * of Google accounts with Disconnect / Reconnect, and the properties that no
 * monitored site uses yet, each with "Add as a site".
 *
 * The OAuth callback lands here with `?gsc=...`. The panel shows that result
 * once as a toast and removes the parameters, so a reload does not repeat it.
 */
import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Loader2 } from 'lucide-react';
import { SiGoogle } from 'react-icons/si';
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
import { ToastAction } from '@/components/ui/toast';
import { useToast } from '@/hooks/use-toast';
import { useAuth } from '@/hooks/use-auth';
import { useCallbackParams } from '@/hooks/use-callback-params';
import {
  isDisabled,
  isNotConfigured,
  searchConsoleKeys,
  useDisconnectSearchConsole,
  useSearchConsoleConnections,
} from '@/hooks/use-search-console';
import { COPY, HELP_URL, callbackToast, plural, startGoogleConnect } from '@/lib/search-console';
import type { ConnectionView } from '@shared/searchConsoleTypes';
import { UnlinkedProperties } from './unlinked-properties';
import { NotConfigured } from '@/components/not-configured';
import { selfHost } from '@/lib/self-host';

/** A toast with a button stays longer than the 5 s default, so the user can read it and act. */
const RETRY_TOAST_MS = 20_000;

/** Show the `?gsc=` result once, then drop it from the address. */
function useCallbackToast(): void {
  const { toast } = useToast();
  const qc = useQueryClient();
  useCallbackParams((params) => {
    const result = callbackToast(params);
    if (!result) return false;
    const { retry, ...shown } = result;
    toast(
      retry
        ? {
            ...shown,
            duration: RETRY_TOAST_MS,
            action: (
              <ToastAction altText={COPY.tryAgain} onClick={startGoogleConnect}>
                {COPY.tryAgain}
              </ToastAction>
            ),
          }
        : shown,
    );
    void qc.invalidateQueries({ queryKey: searchConsoleKeys.connections });
    return true;
  });
}

const buttonBase =
  'inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 max-md:min-h-11 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-1 disabled:opacity-50';

const SECONDARY =
  'border border-slate-300 bg-white text-slate-700 hover:border-slate-400 hover:bg-slate-50';

/** "Not configured", with a link to the help article that explains the setup. */
export function NotConfiguredText() {
  if (selfHost()) return <NotConfigured />;
  return (
    <>
      {COPY.notConfigured}{' '}
      <a
        href={HELP_URL}
        className="font-medium text-blue-700 underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
      >
        How to connect it
      </a>
    </>
  );
}

interface ConnectButtonProps {
  label?: string;
  /** On a page that has another main button. */
  secondary?: boolean;
}

export function ConnectButton({ label = COPY.connect, secondary = false }: ConnectButtonProps) {
  return (
    <button
      type="button"
      onClick={startGoogleConnect}
      className={`${buttonBase} ${secondary ? SECONDARY : 'bg-blue-600 text-white hover:bg-blue-700 active:bg-blue-800'}`}
    >
      <SiGoogle className="h-3.5 w-3.5" aria-hidden />
      {label}
    </button>
  );
}

function ConnectionRow({
  connection,
  onDisconnect,
  busy,
  readOnly,
}: {
  connection: ConnectionView;
  onDisconnect: () => void;
  busy: boolean;
  /** A team member sees the connections but cannot change them. */
  readOnly: boolean;
}) {
  const revoked = connection.status === 'revoked';
  return (
    <li className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-3">
      <div className="min-w-0">
        <div className="truncate font-medium text-slate-900">{connection.googleEmail}</div>
        <div className="mt-0.5 flex items-center gap-2 text-sm">
          <span
            className={`inline-flex items-center gap-1.5 ${revoked ? 'text-amber-700' : 'text-emerald-700'}`}
          >
            <span
              className={`h-1.5 w-1.5 rounded-full ${revoked ? 'bg-amber-500' : 'bg-emerald-500'}`}
              aria-hidden
            />
            {revoked ? 'Access ended' : 'Connected'}
          </span>
          <span className="text-slate-500">
            {plural(connection.properties.length, 'property', 'properties')}
          </span>
        </div>
      </div>
      <div className="flex items-center gap-2">
        {revoked && !readOnly && (
          <button
            type="button"
            onClick={startGoogleConnect}
            aria-label={`Reconnect ${connection.googleEmail}`}
            className={`${buttonBase} border border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-100`}
          >
            Reconnect
          </button>
        )}
        {!readOnly && (
          <button
            type="button"
            onClick={onDisconnect}
            disabled={busy}
            aria-label={`Disconnect ${connection.googleEmail}`}
            className={`${buttonBase} ${SECONDARY}`}
          >
            {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />}
            Disconnect
          </button>
        )}
      </div>
    </li>
  );
}

export function ConnectionsPanel() {
  useCallbackToast();
  const { toast } = useToast();
  const { account } = useAuth();
  const isMember = account?.role === 'member';
  const { data, error, isLoading } = useSearchConsoleConnections();
  const disconnect = useDisconnectSearchConsole();
  const [confirm, setConfirm] = useState<ConnectionView | null>(null);

  // Switched off on the server (SEARCH_CONSOLE_ENABLED): show nothing at all.
  if (isLoading || isDisabled(error)) return null;

  const heading = (
    <h2 id="gsc-heading" className="text-lg font-semibold text-slate-900">
      Google Search Console
    </h2>
  );

  if (error) {
    return (
      <section aria-labelledby="gsc-heading" className="mt-10">
        {heading}
        <p className="mt-2 text-sm text-slate-500">
          {isNotConfigured(error) ? <NotConfiguredText /> : COPY.loadError}
        </p>
      </section>
    );
  }

  const connections = data ?? [];

  function confirmDisconnect() {
    if (!confirm) return;
    const { id, googleEmail } = confirm;
    disconnect.mutate(id, {
      onSuccess: () => toast({ title: `Disconnected ${googleEmail}.` }),
      onError: () =>
        toast({
          title: 'Could not disconnect.',
          description: 'Nothing was changed. Try again in a moment.',
          variant: 'destructive',
        }),
    });
  }

  return (
    <section aria-labelledby="gsc-heading" className="mt-10">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          {heading}
          <p className="mt-1 max-w-xl text-sm text-slate-600">
            See how often Google shows your sites in AI answers and search. GenReady also verifies
            the sites you own in Search Console.
          </p>
          <p className="mt-1 max-w-xl text-sm text-slate-500">
            {isMember ? COPY.ownerOnly : COPY.consentHint}
          </p>
        </div>
        {!isMember && (
          <ConnectButton
            secondary
            label={connections.length ? 'Connect another account' : COPY.connect}
          />
        )}
      </div>

      {connections.length > 0 && (
        <ul className="mt-4 divide-y divide-slate-100 rounded-xl border border-slate-200 bg-white">
          {connections.map((c) => (
            <ConnectionRow
              key={c.id}
              connection={c}
              busy={disconnect.isPending && disconnect.variables === c.id}
              onDisconnect={() => setConfirm(c)}
              readOnly={isMember}
            />
          ))}
        </ul>
      )}

      <UnlinkedProperties connections={connections} />

      <AlertDialog open={confirm !== null} onOpenChange={(open) => !open && setConfirm(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Disconnect {confirm?.googleEmail}?</AlertDialogTitle>
            <AlertDialogDescription>
              GenReady stops reading Search Console data from this Google account and deletes the
              stored daily numbers. A site verified only through this account must be verified
              again. Your sites and their reports stay.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction className="bg-red-600 hover:bg-red-700" onClick={confirmDisconnect}>
              Disconnect
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}
