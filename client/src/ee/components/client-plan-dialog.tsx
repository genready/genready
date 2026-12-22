/**
 * One plan of a site in the client portal: the content for its place, and Prove
 * when the plan is done. The portal is read-only, so there is no action here.
 */
import { useQuery } from '@tanstack/react-query';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { BriefContentView } from '@/components/ai-visibility/brief-content';
import { BriefProve } from '@/components/ai-visibility/brief-prove';
import type { BriefPlace } from '@/components/ai-visibility/brief-dialog';
import { useReturnFocus } from '@/components/ai-visibility/use-return-focus';
import {
  bodyText,
  divider,
  LoadError,
  quietText,
  SafeLink,
  strongText,
} from '@/components/ai-visibility/ui';
import { COPY } from '@/lib/ai-visibility';
import { placeName, shortUrl } from '@/lib/gap-places';
import { portalApi, portalPlanKey } from '../lib/api-clients';

interface ClientPlanDialogProps {
  domainId: string;
  place: BriefPlace;
  briefId: string;
  onClose: () => void;
}

export function ClientPlanDialog({ domainId, place, briefId, onClose }: ClientPlanDialogProps) {
  const returnFocus = useReturnFocus();
  const {
    data: view,
    error,
    refetch,
  } = useQuery({
    queryKey: portalPlanKey(domainId, briefId),
    queryFn: () => portalApi.plan(domainId, briefId),
    staleTime: 5 * 60 * 1000,
    retry: false,
  });
  const isPlatform = place.placeKey.startsWith('host:');
  const host = isPlatform ? place.placeKey.slice('host:'.length) : place.host;

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        onCloseAutoFocus={returnFocus}
        className="flex max-h-[90dvh] w-[calc(100%-1.5rem)] flex-col gap-0 overflow-hidden rounded-lg p-0 sm:max-w-2xl"
      >
        <DialogHeader className={`border-b p-5 pr-12 text-left sm:p-6 sm:pr-12 ${divider}`}>
          <DialogTitle className="break-words">
            {placeName({ kind: place.kind, host, title: place.title })}
          </DialogTitle>
          <DialogDescription asChild>
            <div className={`flex flex-wrap items-center gap-x-2 gap-y-1 text-sm ${bodyText}`}>
              <span className="rounded-md bg-slate-100 px-2 py-0.5 text-xs font-medium">
                {COPY.kindLabel[place.kind]}
              </span>
              {isPlatform ? (
                <span>{host}</span>
              ) : place.kind === 'listen_topic' ? null : (
                <SafeLink url={place.placeKey} label={shortUrl(place.placeKey)} />
              )}
              {view && view.status !== 'open' && (
                <span className={`font-medium ${strongText}`}>{COPY.briefStatus[view.status]}</span>
              )}
            </div>
          </DialogDescription>
        </DialogHeader>
        <div className="min-h-0 flex-1 space-y-6 overflow-y-auto p-5 sm:p-6">
          {view ? (
            <>
              <BriefContentView view={view} />
              {view.prove && (
                <BriefProve
                  prove={view.prove}
                  resultUrl={view.resultUrl}
                  reply={view.kind === 'listen_thread'}
                />
              )}
            </>
          ) : error ? (
            <LoadError onRetry={() => void refetch()} />
          ) : (
            <p className={`text-sm ${quietText}`}>{COPY.loading}</p>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
