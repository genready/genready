/** Connect Cloudflare: the button, the card of a site without a connection, and "Reconnect". */
import { RefreshCw } from 'lucide-react';
import { SiCloudflare } from 'react-icons/si';
import { COPY, connectText, startCloudflareConnect } from '@/lib/ai-bots';
import { Message, primaryButton } from '../ai-visibility/ui';

export const amberButton =
  'inline-flex shrink-0 items-center justify-center gap-1.5 rounded-lg border border-amber-300 bg-amber-50 px-3 py-1.5 text-sm font-medium text-amber-900 transition-colors hover:bg-amber-100 hover:text-amber-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-1 dark:border-amber-700 dark:bg-amber-950 dark:text-amber-100 dark:hover:bg-amber-900 dark:hover:text-amber-100 dark:focus-visible:ring-offset-slate-900';

export function ConnectButton({
  domainId,
  label = COPY.connect,
}: {
  /** The browser comes back to this site. Without it, to the page of all sites. */
  domainId?: string;
  label?: string;
}) {
  return (
    <button
      type="button"
      onClick={() => (domainId ? startCloudflareConnect(domainId) : startCloudflareConnect())}
      className={primaryButton}
    >
      <SiCloudflare className="h-3.5 w-3.5" aria-hidden />
      {label}
    </button>
  );
}

interface ConnectProps {
  domainId: string;
  /** A team member cannot connect: the server answers 403 OWNER_ONLY. */
  isMember: boolean;
}

export function ConnectCard({ domainId, hostname, isMember }: ConnectProps & { hostname: string }) {
  return (
    <Message action={isMember ? undefined : <ConnectButton domainId={domainId} />}>
      <p>{connectText(hostname)}</p>
      <p className="mt-2">{isMember ? COPY.ownerOnly : COPY.connectScope}</p>
    </Message>
  );
}

export function AccessLost({ domainId, isMember }: ConnectProps) {
  return (
    <Message
      action={
        isMember ? undefined : (
          <button
            type="button"
            onClick={() => startCloudflareConnect(domainId)}
            aria-label={`${COPY.reconnect} Cloudflare`}
            className={amberButton}
          >
            <RefreshCw className="h-3.5 w-3.5" aria-hidden />
            {COPY.reconnect}
          </button>
        )
      }
    >
      <p>
        {COPY.accessLost} {isMember && COPY.ownerOnly}
      </p>
    </Message>
  );
}
