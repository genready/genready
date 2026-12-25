/**
 * The section of the site page after "Google Search": the bots that the site refuses, how often
 * each bot reads pages, and the pages to fix first. The numbers come from Cloudflare, which the
 * account owner connects once. Owner and team members only, like the Search Console section.
 */
import { useEffect, useRef, useState } from 'react';
import type { AiBotView } from '@shared/aiBotTypes';
import { useAuth } from '@/hooks/use-auth';
import { isPlanRequired } from '@/hooks/use-ai-visibility';
import {
  isCloudflareDisabled,
  isMoving,
  useAiBots,
  useCloudflareCallback,
  useCloudflareConnections,
  useSetIntentionalBlock,
} from '@/hooks/use-ai-bots';
import { useToast } from '@/hooks/use-toast';
import { trackEvent } from '@/lib/analytics';
import {
  aiBotAccess,
  COPY,
  noVisitsText,
  noZoneText,
  oldEndOf,
  showsPages,
  unconfirmedText,
  waitsInPause,
  windowText,
} from '@/lib/ai-bots';
import { Message, Part, primaryButton, quietText } from '../ai-visibility/ui';
import { BotGroups } from './bot-groups';
import { AccessLost, ConnectButton, ConnectCard } from './connect-card';
import { FixFirstTable } from './fix-first-table';
import { RefusedWarning } from './refused-warning';
import { HEADING_ID, LoadError, Shell } from './ui';
import { UpgradeCard } from './upgrade-card';
import { NotConfigured } from '@/components/not-configured';
import { selfHost } from '@/lib/self-host';

interface AiBotsSectionProps {
  domainId: string;
  hostname: string;
  /** The page shows a list of open issues (#issues-heading). */
  hasIssues: boolean;
  /** Opens the verify dialog of the page. */
  onVerify: () => void;
}

/** One event for each mount, with the first bot of the list. */
function useRefusedShownEvent(domainId: string, bot: string | undefined): void {
  const sent = useRef(false);
  useEffect(() => {
    if (sent.current || !bot) return;
    sent.current = true;
    trackEvent('ai_bots_refused_shown', { domainId, bot });
  }, [domainId, bot]);
}

interface NumbersProps {
  domainId: string;
  view: AiBotView;
  hasIssues: boolean;
  /** The server loads the missed days after a connect. */
  catchingUp: boolean;
  /** Set when the last request failed: a poll, or the reload after a saved block. */
  onRetry?: () => void;
}

/** Why the numbers are not complete or not new. One line, never a warning. */
function LoadLine({ view, catchingUp, onRetry }: Omit<NumbersProps, 'domainId' | 'hasIssues'>) {
  if (onRetry) {
    return (
      <div className="mb-3">
        <LoadError onRetry={onRetry} />
      </div>
    );
  }
  let text: string | null = null;
  if (view.paused) text = COPY.paused;
  else if (view.historyLoading) text = COPY.stillLoading;
  else if (view.syncError) text = COPY.syncError;
  // With a lost access it was the wrong account, so nothing loads.
  else if (catchingUp && view.outdated && !view.accessLost) text = COPY.loadingMissed;
  return text && <p className={`mb-3 text-sm last:mb-0 ${quietText}`}>{text}</p>;
}

function Numbers({ domainId, view, hasIssues, catchingUp, onRetry }: NumbersProps) {
  const { toast } = useToast();
  const block = useSetIntentionalBlock(domainId);
  useRefusedShownEvent(domainId, view.warnings[0]?.bot);

  // Here and not in the warning: the warning is gone when the save ends.
  function setBlock(bot: string, on: boolean) {
    const pressed = document.activeElement;
    block.mutate(
      { bot, on },
      {
        onSuccess: () => {
          if (on) trackEvent('ai_bots_block_marked_intentional', { domainId, bot });
          // The button goes away with the change. Do not move a focus that is elsewhere by now.
          const focused = document.activeElement;
          if (focused === pressed || focused === document.body) {
            document.getElementById(HEADING_ID)?.focus();
          }
        },
        onError: () =>
          toast({
            title: COPY.saveFailed,
            description: COPY.saveFailedHelp,
            variant: 'destructive',
          }),
      },
    );
  }

  const oldEnd = oldEndOf(view);
  const noVisits = view.groups.length === 0;
  return (
    <>
      {view.warnings.length > 0 && (
        <ul>
          {view.warnings.map((w) => (
            <RefusedWarning
              key={w.bot}
              warning={w}
              oldEnd={oldEnd}
              busy={block.isPending}
              onBlockOnPurpose={() => setBlock(w.bot, true)}
            />
          ))}
        </ul>
      )}
      <Part>
        <LoadLine view={view} catchingUp={catchingUp} onRetry={onRetry} />
        {/* While the first load runs, nobody knows yet that no bot came. */}
        {noVisits && !view.historyLoading && <p className="text-sm">{noVisitsText(oldEnd)}</p>}
        {!noVisits && (
          <BotGroups
            groups={view.groups}
            estimated={view.estimated}
            busy={block.isPending}
            onUndo={(bot) => setBlock(bot, false)}
          />
        )}
      </Part>
      {showsPages(view) && (
        <Part>
          <FixFirstTable pages={view.pages} estimated={view.estimated} hasIssues={hasIssues} />
        </Part>
      )}
      {view.unconfirmed > 0 && (
        <Part>
          <p className={`text-sm ${quietText}`}>
            {unconfirmedText(view.unconfirmed, view.estimated)}
          </p>
        </Part>
      )}
    </>
  );
}

interface StateProps extends AiBotsSectionProps {
  view: AiBotView;
  isMember: boolean;
}

/** What the section says in a state without numbers. */
function StateMessage({ view, domainId, hostname, isMember, onVerify }: StateProps) {
  if (waitsInPause(view)) return <Message>{COPY.paused}</Message>;
  switch (view.state) {
    case 'unverified':
      return (
        <Message
          action={
            <button type="button" onClick={onVerify} className={primaryButton}>
              {COPY.verify}
            </button>
          }
        >
          <p>{COPY.verifyFirst}</p>
        </Message>
      );
    case 'not_connected':
      return <ConnectCard domainId={domainId} hostname={hostname} isMember={isMember} />;
    case 'linking':
      return <Message>{COPY.linking}</Message>;
    case 'no_zone':
      return (
        <Message
          action={
            isMember ? undefined : <ConnectButton domainId={domainId} label={COPY.connectAnother} />
          }
        >
          <p>
            {noZoneText(hostname)} {isMember && COPY.ownerOnly}
          </p>
        </Message>
      );
    case 'loading':
      return <Message>{COPY.firstLoad}</Message>;
    case 'load_failed':
      return <Message>{COPY.loadFailed}</Message>;
    case 'no_traffic':
      return <Message>{COPY.noTraffic}</Message>;
    case 'ok':
      return null;
  }
}

function VisitsSection(props: AiBotsSectionProps & { isMember: boolean }) {
  const { domainId, isMember, hasIssues } = props;
  const { connected: catchingUp } = useCloudflareCallback();
  const { data: view, error, refetch } = useAiBots(domainId, true, catchingUp);
  const [retried, setRetried] = useState(false);
  function retry() {
    setRetried(true);
    void refetch();
  }

  if (isCloudflareDisabled(error)) {
    if (!selfHost()) return null;
    return (
      <Shell>
        <Message>
          <NotConfigured />
        </Message>
      </Shell>
    );
  }
  if (isPlanRequired(error)) return <UpgradeOffer domainId={domainId} />;
  // A failed poll ends the polling, so the text of a moving state would wait forever.
  if (error && (!view || (view.state !== 'ok' && isMoving(view)))) {
    return (
      <Shell>
        <Message>
          <LoadError onRetry={retry} />
        </Message>
      </Shell>
    );
  }
  if (!view) {
    // Only the first answer tells if the server has the feature on, so nothing shows before it.
    if (!retried) return null;
    return (
      <Shell>
        <Message>{COPY.loading}</Message>
      </Shell>
    );
  }
  if (view.state !== 'ok') {
    // Without access only "Reconnect" helps. A paused site loads nothing after it either.
    return (
      <Shell>
        {view.accessLost && <AccessLost domainId={domainId} isMember={isMember} />}
        {(!view.accessLost || waitsInPause(view)) && <StateMessage {...props} view={view} />}
      </Shell>
    );
  }
  return (
    <Shell aside={windowText(oldEndOf(view))}>
      {view.accessLost && <AccessLost domainId={domainId} isMember={isMember} />}
      <Numbers
        domainId={domainId}
        view={view}
        hasIssues={hasIssues}
        catchingUp={catchingUp}
        onRetry={error ? retry : undefined}
      />
    </Shell>
  );
}

/**
 * The server can have Cloudflare off, and then a paid plan gives nothing. The list of connections
 * needs no plan, so its answer tells. Nothing shows before it.
 */
function UpgradeOffer({ domainId }: { domainId: string }) {
  const { data, error } = useCloudflareConnections();
  if (!data || isCloudflareDisabled(error)) return null;
  return (
    <Shell>
      <UpgradeCard domainId={domainId} />
    </Shell>
  );
}

export function AiBotsSection(props: AiBotsSectionProps) {
  const { user, isAdmin, account } = useAuth();
  const access = aiBotAccess({ user, isAdmin, account });
  if (access === 'none') return null;
  if (access === 'upgrade') return <UpgradeOffer domainId={props.domainId} />;
  // The key gives another site its own events and its own save state.
  return <VisitsSection key={props.domainId} {...props} isMember={account?.role === 'member'} />;
}
