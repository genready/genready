/** Connect Cloudflare: the button, the card of a site without a connection, and "Reconnect". */
import { RefreshCw } from 'lucide-react';
import { SiCloudflare } from 'react-icons/si';
import { COPY, connectText, HELP_URL, startCloudflareConnect } from '@/lib/ai-bots';
import {
  amberButton,
  linkClass,
  Message,
  primaryButton,
  secondaryButton,
} from '../ai-visibility/ui';
import { cloudPage } from '@shared/selfHostPages';

export function ConnectButton({
  domainId,
  label = COPY.connect,
  secondary = false,
}: {
  /** The browser comes back to this site. Without it, to the page of all sites. */
  domainId?: string;
  label?: string;
  /** On a page that has another main button. */
  secondary?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={() => (domainId ? startCloudflareConnect(domainId) : startCloudflareConnect())}
      className={secondary ? secondaryButton : primaryButton}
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
      <p>
        {connectText(hostname)}{' '}
        <a href={cloudPage(HELP_URL)} className={`${linkClass} underline`}>
          {COPY.readGuide}
        </a>
      </p>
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
