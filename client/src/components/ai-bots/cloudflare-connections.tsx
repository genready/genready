/**
 * The Cloudflare connections on the page of all sites, next to the Search Console ones: each
 * account with its sites, and Disconnect. An account that lost the plan still sees a connection
 * that exists, so that it can disconnect it. The OAuth callback can land here with `?cf=...`.
 */
import { useRef, useState } from 'react';
import { Loader2 } from 'lucide-react';
import type { CloudflareConnectionView } from '@shared/aiBotTypes';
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
import { useAuth } from '@/hooks/use-auth';
import {
  isCloudflareDisabled,
  useCloudflareCallback,
  useCloudflareConnections,
  useDisconnectCloudflare,
} from '@/hooks/use-ai-bots';
import { useToast } from '@/hooks/use-toast';
import { aiBotAccess, COPY, startCloudflareConnect } from '@/lib/ai-bots';
import { secondaryButton } from '../ai-visibility/ui';
import { amberButton } from '../ai-visibility/styles';
import { ConnectButton } from './connect-card';
import { selfHost } from '@/lib/self-host';
import { NotConfigured } from '@/components/not-configured';
import { buttonVariants } from '@/components/ui/button';

interface Site {
  id: string;
  hostname: string;
}

function siteNames(connection: CloudflareConnectionView, sites: Site[]): string {
  const ids = new Set(connection.zones.flatMap((z) => z.domainIds));
  const names = sites.filter((s) => ids.has(s.id)).map((s) => s.hostname);
  return names.length > 0 ? names.join(', ') : COPY.noLinkedSite;
}

interface ConnectionRowProps {
  connection: CloudflareConnectionView;
  sites: Site[];
  busy: boolean;
  canReconnect: boolean;
  /** Undefined for a team member, who only reads. */
  onDisconnect?: () => void;
}

function ConnectionRow({
  connection,
  sites,
  busy,
  canReconnect,
  onDisconnect,
}: ConnectionRowProps) {
  const { label, status } = connection;
  const revoked = status === 'revoked';
  return (
    <li className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-3">
      <div className="min-w-0">
        <div className="truncate font-medium text-slate-900">{label}</div>
        <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-sm">
          <span
            className={`inline-flex items-center gap-1.5 ${revoked ? 'text-amber-700' : 'text-emerald-700'}`}
          >
            <span
              className={`h-1.5 w-1.5 rounded-full ${revoked ? 'bg-amber-500' : 'bg-emerald-500'}`}
              aria-hidden
            />
            {revoked ? 'Access ended' : 'Connected'}
          </span>
          <span className="min-w-0 break-words text-slate-500">{siteNames(connection, sites)}</span>
        </div>
      </div>
      {onDisconnect && (
        <div className="flex items-center gap-2">
          {revoked && canReconnect && (
            <button
              type="button"
              onClick={() => startCloudflareConnect()}
              aria-label={`${COPY.reconnect} ${label}`}
              className={amberButton}
            >
              {COPY.reconnect}
            </button>
          )}
          <button
            type="button"
            onClick={() => !busy && onDisconnect()}
            aria-disabled={busy}
            aria-label={`${COPY.disconnect} ${label}`}
            className={`${secondaryButton} aria-disabled:cursor-not-allowed aria-disabled:opacity-50`}
          >
            {busy && (
              <Loader2
                className="h-3.5 w-3.5 animate-spin motion-reduce:animate-none"
                aria-hidden
              />
            )}
            {COPY.disconnect}
          </button>
        </div>
      )}
    </li>
  );
}

function Panel({ sites, hasFeature, isMember }: PanelProps) {
  const { linking } = useCloudflareCallback();
  const { toast } = useToast();
  const { data, error, isLoading } = useCloudflareConnections(linking);
  const disconnect = useDisconnectCloudflare();
  const [confirm, setConfirm] = useState<CloudflareConnectionView | null>(null);
  const opener = useRef<Element | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);

  const connections = data ?? [];
  const off = isCloudflareDisabled(error);
  if (isLoading || (off && !selfHost())) return null;
  if (!hasFeature && connections.length === 0) return null;

  function ask(connection: CloudflareConnectionView) {
    opener.current = document.activeElement;
    setConfirm(connection);
  }

  function confirmDisconnect() {
    if (!confirm) return;
    const { id, label } = confirm;
    disconnect.mutate(id, {
      onSuccess: () => {
        toast({ title: `Disconnected ${label}.` });
        // The row goes away, and its button with it.
        heading.current?.focus();
      },
      onError: () =>
        toast({
          title: COPY.disconnectFailed,
          description: COPY.saveFailedHelp,
          variant: 'destructive',
        }),
    });
  }

  return (
    <section aria-labelledby="cloudflare-heading" className="mt-10">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2
            id="cloudflare-heading"
            ref={heading}
            tabIndex={-1}
            className="text-lg font-semibold text-slate-900 focus:outline-none"
          >
            {COPY.connectionsTitle}
          </h2>
          <p className="mt-1 max-w-xl text-sm text-slate-600">{COPY.connectionsIntro}</p>
          {hasFeature && (
            <p className="mt-1 max-w-xl text-sm text-slate-500">
              {isMember ? COPY.ownerOnly : COPY.connectScope}
            </p>
          )}
        </div>
        {hasFeature && !isMember && !error && (
          <ConnectButton
            secondary
            label={connections.length ? COPY.connectAnother : COPY.connect}
          />
        )}
      </div>

      {error && (
        <p className="mt-2 text-sm text-slate-500">
          {off ? <NotConfigured /> : COPY.connectionsError}
        </p>
      )}

      {connections.length > 0 && (
        <ul className="mt-4 divide-y divide-slate-100 rounded-xl border border-slate-200 bg-white">
          {connections.map((c) => (
            <ConnectionRow
              key={c.id}
              connection={c}
              sites={sites}
              busy={disconnect.isPending && disconnect.variables === c.id}
              canReconnect={hasFeature}
              onDisconnect={isMember ? undefined : () => ask(c)}
            />
          ))}
        </ul>
      )}

      <AlertDialog open={confirm !== null} onOpenChange={(open) => !open && setConfirm(null)}>
        <AlertDialogContent
          onCloseAutoFocus={(event) => {
            // Radix gives the focus back only to a trigger, and this dialog has none.
            event.preventDefault();
            if (opener.current instanceof HTMLElement) opener.current.focus();
          }}
        >
          <AlertDialogHeader>
            <AlertDialogTitle>Disconnect {confirm?.label}?</AlertDialogTitle>
            <AlertDialogDescription>{COPY.disconnectText}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className={buttonVariants({ variant: 'destructive' })}
              onClick={confirmDisconnect}
            >
              {COPY.disconnect}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}

interface PanelProps {
  /** The names of the linked sites come from here. */
  sites: Site[];
  hasFeature: boolean;
  isMember: boolean;
}

export function CloudflareConnections({ sites }: { sites: Site[] }) {
  const { user, isAdmin, account } = useAuth();
  const access = aiBotAccess({ user, isAdmin, account });
  if (access === 'none') return null;
  return (
    <Panel sites={sites} hasFeature={access === 'full'} isMember={account?.role === 'member'} />
  );
}
