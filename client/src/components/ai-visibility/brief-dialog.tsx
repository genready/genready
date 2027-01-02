/**
 * One brief: the content for its place, then "I did it" or "Dismiss". A done
 * brief shows Prove. The dialog mounts when it opens, so it takes the focus back
 * with useReturnFocus.
 */
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Loader2 } from 'lucide-react';
import type { BriefView, GapPlace } from '@shared/aiGapTypes';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { apiMessage, useBrief, useUpdateBrief } from '@/hooks/use-ai-gaps';
import { COPY } from '@/lib/ai-visibility';
import { placeName, shortUrl } from '@/lib/gap-places';
import type { PlanSite } from '@shared/planText';
import { BriefContentView } from './brief-content';
import { PlanHandoff, trackHandoff } from './plan-handoff';
import { BriefProve } from './brief-prove';
import { useReturnFocus } from './use-return-focus';
import {
  bodyText,
  divider,
  errorText,
  LoadError,
  primaryButton,
  quietText,
  SafeLink,
  secondaryButton,
  strongText,
} from './ui';

/** What the dialog needs of a place: a place of the list or a brief of the site. */
export type BriefPlace = Pick<GapPlace, 'placeKey' | 'kind' | 'title' | 'host'>;

interface BriefDialogProps {
  domainId: string;
  place: BriefPlace;
  briefId: string;
  /** The facts of the customer's site for the hand-off. Without them the dialog only shows the plan. */
  site?: PlanSite;
  onClose: () => void;
}

const URL_ID = 'aiv-result-url';
const HINT_ID = 'aiv-result-url-hint';
const ERROR_ID = 'aiv-brief-error';

interface ActionsProps {
  view: BriefView;
  domainId: string;
  /** Called when the brief changed: the focus has to move, the buttons are gone. */
  onChanged: () => void;
}

/** "I did it" with its link field, and "Dismiss". */
function Actions({ view, domainId, onChanged }: ActionsProps) {
  const update = useUpdateBrief(domainId);
  const [form, setForm] = useState(false);
  const [url, setUrl] = useState('');
  const doneButton = useRef<HTMLButtonElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const opened = useRef(false);
  // A platform or own-site brief needs the link of the work. An article does not.
  const required = view.kind !== 'article';
  const hint = view.kind === 'listen_thread' ? COPY.replyLinkHint : COPY.linkRequired;
  const { isPending, error } = update;

  useEffect(() => {
    if (form) input.current?.focus();
    else if (opened.current) doneButton.current?.focus();
    opened.current = form;
  }, [form]);

  const send = (body: { action: 'dismiss' } | { action: 'done'; resultUrl?: string }) =>
    update.mutate({ briefId: view.id, ...body }, { onSuccess: onChanged });

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (isPending || (required && !url.trim())) return;
    send(url.trim() ? { action: 'done', resultUrl: url.trim() } : { action: 'done' });
  };

  const message = error && !isPending ? apiMessage(error, COPY.actionFailed) : null;

  return (
    <div className={`border-t bg-slate-50/60 p-5 dark:bg-slate-900/30 sm:p-6 ${divider}`}>
      {form ? (
        <form onSubmit={submit} noValidate className="space-y-3">
          <div>
            <label htmlFor={URL_ID} className={`text-sm font-medium ${strongText}`}>
              {COPY.resultUrlLabel[view.kind]}
            </label>
            <input
              id={URL_ID}
              ref={input}
              type="text"
              inputMode="url"
              autoComplete="off"
              spellCheck={false}
              required={required}
              value={url}
              disabled={isPending}
              onChange={(e) => setUrl(e.target.value)}
              aria-invalid={message ? true : undefined}
              aria-describedby={message ? ERROR_ID : required ? HINT_ID : undefined}
              className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 max-md:min-h-11 text-sm text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-50"
            />
            {required && !message && (
              <p id={HINT_ID} className={`mt-1 text-sm ${quietText}`}>
                {hint}
              </p>
            )}
            {message && (
              <p id={ERROR_ID} role="alert" className={`mt-1 ${errorText}`}>
                {message}
              </p>
            )}
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="submit"
              disabled={isPending || (required && !url.trim())}
              className={primaryButton}
            >
              {isPending && (
                <Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" aria-hidden />
              )}
              {COPY.confirmDone}
            </button>
            <button
              type="button"
              disabled={isPending}
              onClick={() => setForm(false)}
              className={secondaryButton}
            >
              {COPY.cancel}
            </button>
          </div>
        </form>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            ref={doneButton}
            disabled={isPending}
            onClick={() => setForm(true)}
            className={primaryButton}
          >
            {COPY.markDone}
          </button>
          <button
            type="button"
            disabled={isPending}
            onClick={() => send({ action: 'dismiss' })}
            className={secondaryButton}
          >
            {COPY.dismiss}
          </button>
          {message && (
            <p id={ERROR_ID} role="alert" className={`basis-full ${errorText}`}>
              {message}
            </p>
          )}
        </div>
      )}
    </div>
  );
}

export function BriefDialog({ domainId, place, briefId, site, onClose }: BriefDialogProps) {
  const returnFocus = useReturnFocus();
  const { data: view, error, refetch } = useBrief(domainId, briefId);
  const title = useRef<HTMLHeadingElement>(null);
  const prove = useRef<HTMLHeadingElement>(null);
  const isPlatform = place.placeKey.startsWith('host:');
  const host = isPlatform ? place.placeKey.slice('host:'.length) : place.host;

  // The buttons of the brief go away when it changes, so the focus moves on to the result.
  const focusResult = () => requestAnimationFrame(() => (prove.current ?? title.current)?.focus());

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        onCloseAutoFocus={returnFocus}
        className="flex max-h-[90dvh] w-[calc(100%-1.5rem)] flex-col gap-0 overflow-hidden rounded-lg p-0 sm:max-w-2xl"
      >
        <DialogHeader className={`border-b p-5 pr-12 text-left sm:p-6 sm:pr-12 ${divider}`}>
          <DialogTitle ref={title} tabIndex={-1} className="break-words focus:outline-none">
            {placeName({ kind: place.kind, host, title: place.title })}
          </DialogTitle>
          <DialogDescription asChild>
            <div className={`flex flex-wrap items-center gap-x-2 gap-y-1 text-sm ${bodyText}`}>
              <span className="rounded-md bg-slate-100 px-2 py-0.5 text-xs font-medium dark:bg-slate-700">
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
              {site && <PlanHandoff view={view} site={site} domainId={domainId} />}
              <BriefContentView
                view={view}
                onEmail={site ? () => trackHandoff(domainId, view.kind, 'email') : undefined}
              />
              {view.prove && (
                <BriefProve
                  ref={prove}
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
        {view?.status === 'open' && (
          <Actions view={view} domainId={domainId} onChanged={focusResult} />
        )}
      </DialogContent>
    </Dialog>
  );
}
