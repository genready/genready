/**
 * The free AI snapshot on a page report: the offer, the wait and the result. The
 * server decides the state (server/services/aiTracking/snapshotOffer.ts). Until
 * it answers, and when it does not, the report shows no card.
 */
import { useEffect, useId, useRef, type ReactNode } from 'react';
import { Link } from 'wouter';
import type { SnapshotOffer } from '@shared/aiVisibilityTypes';
import { CloudOnly } from '@/components/cloud-only';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { useStartSnapshot } from '@/hooks/use-snapshot-offer';
import { COPY, OFFER_COPY } from '@/lib/ai-visibility';
import { trackEvent } from '@/lib/analytics';
import { sitePath } from '@/lib/app-paths';
import { SnapshotPreview, SnapshotResult } from './snapshot-result';
import { bodyText, divider, errorText, linkClass, quietText, strongText } from './styles';
import { UpgradePrompt } from './upgrade-prompt';

interface SnapshotOfferCardProps {
  reportId: string;
  /** Undefined: not loaded, or it does not load. */
  offer: SnapshotOffer | undefined;
  /** False when the page has a more urgent button. */
  isMain: boolean;
  /** False while its tab is closed: the page keeps it there, but nobody sees it. */
  isOpen: boolean;
}

export function SnapshotOfferCard({ reportId, offer, isMain, isOpen }: SnapshotOfferCardProps) {
  const headingId = useId();
  useOfferShown(reportId, isOpen ? offer?.state : undefined);
  if (!offer || offer.state === 'hidden') return null;
  return (
    <CloudOnly>
      <Card className="overflow-hidden border-0 shadow-lg shadow-slate-200/50 print:hidden">
        <section aria-labelledby={headingId} data-testid="snapshot-offer">
          <Content
            reportId={reportId}
            offer={offer}
            isMain={isMain}
            isOpen={isOpen}
            headingId={headingId}
          />
        </section>
      </Card>
    </CloudOnly>
  );
}

/** Counts a person who can start a snapshot, one time for each open report. */
function useOfferShown(reportId: string, state: SnapshotOffer['state'] | undefined) {
  const counted = useRef(false);
  useEffect(() => {
    if (counted.current || (state !== 'sign_up' && state !== 'available')) return;
    counted.current = true;
    trackEvent('ai_snapshot_offer_shown', { reportId, state });
  }, [reportId, state]);
}

type ContentProps = SnapshotOfferCardProps & { offer: SnapshotOffer; headingId: string };

function Content({ reportId, offer, isMain, isOpen, headingId }: ContentProps) {
  const { state, hostname, site, view } = offer;
  switch (state) {
    case 'sign_up':
    case 'available':
      return (
        <Offer hostname={hostname} headingId={headingId}>
          {state === 'sign_up' ? (
            <SignUp isMain={isMain} />
          ) : (
            <Start reportId={reportId} hostname={hostname} isMain={isMain} />
          )}
        </Offer>
      );
    case 'queued':
    case 'running':
      return (
        <Text
          headingId={headingId}
          title={state === 'queued' ? COPY.snapshotQueued : OFFER_COPY.running(hostname)}
        >
          <p role="status">{OFFER_COPY.wait}</p>
        </Text>
      );
    case 'done':
      return (
        // The parts have the padding of the site page. With this one they line up with the report.
        <div className="md:p-4">
          <h3 id={headingId} className="sr-only">
            {OFFER_COPY.title}
          </h3>
          {view && <SnapshotResult view={view} />}
          {site && (
            <div className={`border-t ${divider}`}>
              <UpgradePrompt isOpen={isOpen} />
            </div>
          )}
        </div>
      );
    case 'other_site':
      return (
        <Text headingId={headingId} title={OFFER_COPY.usedTitle}>
          {site ? (
            <p>
              {OFFER_COPY.oneSite}{' '}
              <Link href={sitePath(site.id, 'visibility')} className={linkClass}>
                {OFFER_COPY.openSite(site.hostname)}
              </Link>
            </p>
          ) : (
            <p>{OFFER_COPY.usedOnRemovedSite}</p>
          )}
        </Text>
      );
    case 'taken':
      return (
        <Text headingId={headingId} title={OFFER_COPY.takenTitle}>
          <p>{OFFER_COPY.taken(hostname)}</p>
        </Text>
      );
    default:
      return null;
  }
}

interface TextProps {
  headingId: string;
  title: string;
  children: ReactNode;
}

function Text({ headingId, title, children }: TextProps) {
  return (
    <CardContent className="p-6 md:p-10">
      <h3 id={headingId} className={`text-xl font-semibold ${strongText}`}>
        {title}
      </h3>
      <div className={`mt-2 max-w-prose text-sm ${bodyText}`}>{children}</div>
    </CardContent>
  );
}

interface OfferProps {
  hostname: string;
  headingId: string;
  children: ReactNode;
}

function Offer({ hostname, headingId, children }: OfferProps) {
  return (
    <CardContent className="grid items-center gap-x-12 gap-y-6 p-6 md:grid-cols-[3fr_2fr] md:p-10">
      <div className="min-w-0">
        <h3 id={headingId} className={`text-xl font-semibold ${strongText}`}>
          {OFFER_COPY.title}
        </h3>
        <p className={`mt-2 max-w-prose text-sm [overflow-wrap:anywhere] ${bodyText}`}>
          {OFFER_COPY.text(hostname)}
        </p>
        <div className="mt-5">{children}</div>
      </div>
      <SnapshotPreview />
    </CardContent>
  );
}

function SignUp({ isMain }: { isMain: boolean }) {
  const back = encodeURIComponent(window.location.pathname + window.location.search);
  return (
    <>
      {/* A link would be blue without a text color of its own. */}
      <Button
        asChild
        variant={isMain ? 'default' : 'outline'}
        className={isMain ? undefined : 'text-foreground'}
      >
        <a href={`/auth/register?returnTo=${back}`}>{OFFER_COPY.signUp}</a>
      </Button>
      <p className={`mt-3 text-sm ${quietText}`}>
        {OFFER_COPY.haveAccount}{' '}
        <a href={`/auth/login?returnTo=${back}`} className={linkClass}>
          {OFFER_COPY.signIn}
        </a>
      </p>
    </>
  );
}

interface StartProps {
  reportId: string;
  hostname: string;
  isMain: boolean;
}

function Start({ reportId, hostname, isMain }: StartProps) {
  const start = useStartSnapshot(reportId);
  // A second click comes before the next render: only the ref stops it.
  const sent = useRef(false);
  const onClick = () => {
    if (sent.current) return;
    sent.current = true;
    start.mutate(undefined, { onSettled: () => void (sent.current = false) });
  };
  return (
    <>
      <Button variant={isMain ? 'default' : 'outline'} onClick={onClick} disabled={start.isPending}>
        {OFFER_COPY.start}
      </Button>
      <p className={`mt-3 text-sm [overflow-wrap:anywhere] ${quietText}`}>
        {OFFER_COPY.addsSite(hostname)}
      </p>
      {start.isError && (
        <p role="alert" className={`mt-2 ${errorText}`}>
          {OFFER_COPY.startError}
        </p>
      )}
    </>
  );
}
