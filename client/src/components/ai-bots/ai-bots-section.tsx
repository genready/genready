/**
 * The section of the site page after "Google Search": the bots that the site refuses, how often
 * each bot reads pages, and the pages to fix first. The numbers come from Cloudflare, which the
 * account owner connects once. Owner and team members only, like the Search Console section.
 */
import { useEffect, useRef } from 'react';
import type { AiBotView } from '@shared/aiBotTypes';
import { useAuth } from '@/hooks/use-auth';
import { isPlanRequired } from '@/hooks/use-ai-visibility';
import {
  isCloudflareDisabled,
  useAiBots,
  useCloudflareCallback,
  useSetIntentionalBlock,
} from '@/hooks/use-ai-bots';
import { useToast } from '@/hooks/use-toast';
import { trackEvent } from '@/lib/analytics';
import { aiBotAccess, COPY, noZoneText, unconfirmedText, upgradeOrNone } from '@/lib/ai-bots';
import { Message, Part, primaryButton, quietText } from '../ai-visibility/ui';
import { BotGroups } from './bot-groups';
import { AccessLost, ConnectButton, ConnectCard } from './connect-card';
import { FixFirstTable } from './fix-first-table';
import { RefusedWarning } from './refused-warning';
import { HEADING_ID, LoadError, Shell } from './ui';
import { UpgradeCard } from './upgrade-card';

interface AiBotsSectionProps {
  domainId: string;
  hostname: string;
  /** Over the site limit of the plan: the server loads no new visits. */
  paused: boolean;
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
  paused: boolean;
  /** Set when a poll of the running first load failed. The polling ended with it. */
  onRetry?: () => void;
}

/** Why the numbers are not complete or not new. One line, never a warning. */
function LoadLine({ view, paused, onRetry }: Omit<NumbersProps, 'domainId'>) {
  if (view.historyLoading && onRetry) {
    return (
      <div className="mb-3">
        <LoadError onRetry={onRetry} />
      </div>
    );
  }
  let text: string | null = null;
  if (paused) text = COPY.paused;
  else if (view.historyLoading) text = COPY.stillLoading;
  else if (view.syncError) text = COPY.syncError;
  return text && <p className={`mb-3 text-sm last:mb-0 ${quietText}`}>{text}</p>;
}

function Numbers({ domainId, view, paused, onRetry }: NumbersProps) {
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

  const noVisits = view.groups.length === 0;
  return (
    <>
      {view.warnings.length > 0 && (
        <ul>
          {view.warnings.map((w) => (
            <RefusedWarning
              key={w.bot}
              warning={w}
              busy={block.isPending}
              onBlockOnPurpose={() => setBlock(w.bot, true)}
            />
          ))}
        </ul>
      )}
      <Part>
        <LoadLine view={view} paused={paused} onRetry={onRetry} />
        {/* While the first load runs, nobody knows yet that no bot came. */}
        {noVisits && !view.historyLoading && <p className="text-sm">{COPY.noVisits}</p>}
        {!noVisits && (
          <BotGroups
            groups={view.groups}
            estimated={view.estimated}
            busy={block.isPending}
            onUndo={(bot) => setBlock(bot, false)}
          />
        )}
      </Part>
      {!noVisits && (
        <Part>
          <FixFirstTable pages={view.pages} estimated={view.estimated} />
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

function isFirstLoad({ state }: AiBotView): boolean {
  return state === 'loading' || state === 'load_failed';
}

/** What the section says in a state without numbers. */
function StateMessage({ view, domainId, hostname, paused, isMember, onVerify }: StateProps) {
  if (paused && isFirstLoad(view)) return <Message>{COPY.paused}</Message>;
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
  const { domainId, isMember, paused } = props;
  const { data: view, error, refetch } = useAiBots(domainId, true);
  useCloudflareCallback();

  if (isCloudflareDisabled(error)) return null;
  if (isPlanRequired(error)) return <NoAccess access={upgradeOrNone()} domainId={domainId} />;
  // A failed poll ends the polling of the first load, so its text would wait forever.
  if (error && (!view || view.state === 'loading')) {
    return (
      <Shell>
        <Message>
          <LoadError onRetry={() => void refetch()} />
        </Message>
      </Shell>
    );
  }
  if (!view) {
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
        {(!view.accessLost || (paused && isFirstLoad(view))) && (
          <StateMessage {...props} view={view} />
        )}
      </Shell>
    );
  }
  return (
    <Shell aside={COPY.window}>
      {view.accessLost && <AccessLost domainId={domainId} isMember={isMember} />}
      <Numbers
        domainId={domainId}
        view={view}
        paused={paused}
        onRetry={error ? () => void refetch() : undefined}
      />
    </Shell>
  );
}

function NoAccess({ access, domainId }: { access: 'upgrade' | 'none'; domainId: string }) {
  if (access === 'none') return null;
  return (
    <Shell>
      <UpgradeCard domainId={domainId} />
    </Shell>
  );
}

export function AiBotsSection(props: AiBotsSectionProps) {
  const { user, isAdmin, account } = useAuth();
  const access = aiBotAccess({ user, isAdmin, account });
  if (access !== 'full') return <NoAccess access={access} domainId={props.domainId} />;
  // The key gives another site its own events and its own save state.
  return <VisitsSection key={props.domainId} {...props} isMember={account?.role === 'member'} />;
}
