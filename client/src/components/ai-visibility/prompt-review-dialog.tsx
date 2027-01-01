/**
 * The setup and the edit of the tracked prompts. Setup: ask for suggestions
 * (step 1), then review them (step 2). Edit: step 2 with the saved prompts.
 * The user is asked before unsaved prompts, or suggestions on the way, are lost.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { MAX_SETUP_PAGES } from '@shared/aiTracking';
import { Loader2 } from 'lucide-react';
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
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  aiVisibilityKeys,
  apiErrorCode,
  useAiProfile,
  useSetupDraft,
  useSetupSource,
} from '@/hooks/use-ai-visibility';
import { COPY, setupErrorText, setupSourceText } from '@/lib/ai-visibility';
import { emptyForm, formFromDraft, formFromProfile, type PromptForm } from '@/lib/prompt-form';
import { PromptEditor } from './prompt-editor';
import { SetupPagePicker } from './setup-page-picker';
import { useReturnFocus } from './use-return-focus';
import {
  bodyText,
  errorText,
  LoadError,
  primaryButton,
  quietText,
  secondaryButton,
  strongText,
} from './ui';

/** What a close would lose. 'saving' cannot be stopped. */
export type CloseGuard = 'none' | 'waiting' | 'changed' | 'saving';

interface PromptReviewDialogProps {
  domainId: string;
  hostname: string;
  /** 'setup': nothing is saved yet. 'edit': change the saved prompts. */
  mode: 'setup' | 'edit';
  searchConsoleAvailable: boolean;
  onClose: () => void;
}

interface StepProps {
  domainId: string;
  onGuard: (guard: CloseGuard) => void;
  /** Asks first when there is something to lose. */
  onCancel: () => void;
  onClose: () => void;
}

interface SuggestStepProps extends Pick<StepProps, 'domainId' | 'onGuard'> {
  hostname: string;
  searchConsoleAvailable: boolean;
  onDraft: (form: PromptForm) => void;
  onByHand: () => void;
}

function SuggestStep(props: SuggestStepProps) {
  const { domainId, hostname, onGuard, searchConsoleAvailable, onDraft, onByHand } = props;
  const [useSearchConsole, setUseSearchConsole] = useState(false);
  const setup = useSetupDraft(domainId);
  // Also true while the list loads again: the old list would fail a second time.
  const { data: source, isFetching: sourceLoading } = useSetupSource(domainId);
  const qc = useQueryClient();
  // Null until the user changes the list: then the first pages of the scan are selected.
  const [chosen, setChosen] = useState<string[] | null>(null);
  const choice = source?.kind === 'site_analysis' ? source.pages : null;
  // A new scan can finish while the dialog is open, so a chosen page can be gone.
  const left = (choice ?? []).filter((url) => chosen?.includes(url));
  const lost = choice && chosen ? chosen.length - left.length : 0;
  const startAgain = !chosen || (lost > 0 && left.length === 0);
  const selected = startAgain ? (choice ?? []).slice(0, MAX_SETUP_PAGES) : left;
  const { isPending, error } = setup;
  const noScan = source?.kind === 'none';
  const byHand = noScan || (error && !isPending);
  // isPending reaches the button one render later, so a double click needs its own lock.
  const busy = useRef(false);
  useEffect(() => onGuard(isPending ? 'waiting' : 'none'), [isPending, onGuard]);

  const suggest = () => {
    if (busy.current) return;
    busy.current = true;
    const body = {
      useSearchConsole: searchConsoleAvailable && useSearchConsole,
      ...(choice ? { pages: selected } : {}),
    };
    setup.mutate(body, {
      onSuccess: (draft) => onDraft(formFromDraft(draft)),
      onError: (err) => {
        if (apiErrorCode(err) !== 'PAGES_CHANGED') return;
        void qc.invalidateQueries({ queryKey: aiVisibilityKeys.setupSource(domainId) });
      },
      onSettled: () => {
        busy.current = false;
      },
    });
  };

  return (
    <div className="min-h-0 space-y-5 overflow-y-auto p-5 sm:p-6">
      <DialogHeader className="pr-6 text-left">
        <DialogTitle>{COPY.setupTitle}</DialogTitle>
        <DialogDescription className={`leading-relaxed ${bodyText}`}>
          {setupSourceText(source)}
        </DialogDescription>
      </DialogHeader>
      {choice && (
        <SetupPagePicker
          hostname={hostname}
          pages={choice}
          selected={selected}
          day={source?.day ?? null}
          notice={lost > 0 ? COPY.pagesLost(lost, left.length) : undefined}
          disabled={isPending || sourceLoading}
          onChange={setChosen}
        />
      )}
      {source?.kind === 'page_report' && (
        <p className={`break-all text-sm ${quietText}`}>{source.pages[0]}</p>
      )}
      {searchConsoleAvailable && (
        <div className="flex items-start gap-3">
          <input
            id="aiv-use-search-console"
            type="checkbox"
            checked={useSearchConsole}
            disabled={isPending}
            onChange={(e) => setUseSearchConsole(e.target.checked)}
            aria-describedby="aiv-use-search-console-hint"
            className="mt-1 h-4 w-4 shrink-0 accent-blue-600"
          />
          <div className="text-sm">
            <label htmlFor="aiv-use-search-console" className={`font-medium ${strongText}`}>
              {COPY.useSearchConsole}
            </label>
            <p id="aiv-use-search-console-hint" className={`mt-0.5 ${quietText}`}>
              {COPY.useSearchConsoleHint}
            </p>
          </div>
        </div>
      )}
      {error && !isPending && (
        <p role="alert" className={errorText}>
          {setupErrorText(apiErrorCode(error), error.message)}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          onClick={suggest}
          disabled={isPending || sourceLoading || noScan || (!!choice && selected.length === 0)}
          className={primaryButton}
        >
          {isPending && (
            <Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" aria-hidden />
          )}
          {error && !isPending ? COPY.retry : COPY.suggest}
        </button>
        {byHand && (
          <button type="button" onClick={onByHand} className={secondaryButton}>
            {COPY.addByHand}
          </button>
        )}
        <p role="status" className={`text-sm ${quietText}`}>
          {isPending ? COPY.suggesting : ''}
        </p>
      </div>
    </div>
  );
}

function SetupFlow({
  hostname,
  searchConsoleAvailable,
  ...step
}: StepProps & Pick<PromptReviewDialogProps, 'hostname' | 'searchConsoleAvailable'>) {
  const [form, setForm] = useState<PromptForm | null>(null);
  if (form) return <PromptEditor {...step} initial={form} firstSave />;
  return (
    <SuggestStep
      domainId={step.domainId}
      hostname={hostname}
      onGuard={step.onGuard}
      searchConsoleAvailable={searchConsoleAvailable}
      onDraft={setForm}
      onByHand={() => setForm(emptyForm(hostname))}
    />
  );
}

function EditFlow(step: StepProps) {
  const profile = useAiProfile(step.domainId, true);
  // Taken once, from data that is not being replaced. A later refetch must not
  // overwrite the edits.
  const [form, setForm] = useState<PromptForm | null>(null);
  const ready = profile.data && !profile.isFetching && !profile.isError;
  if (!form && ready) setForm(formFromProfile(profile.data));

  if (form) return <PromptEditor {...step} initial={form} firstSave={false} />;
  return (
    <div className="space-y-5 p-5 sm:p-6">
      <DialogHeader className="pr-6 text-left">
        <DialogTitle>{COPY.editTitle}</DialogTitle>
        <DialogDescription className={bodyText}>{COPY.reviewText}</DialogDescription>
      </DialogHeader>
      {profile.isError && !profile.isFetching ? (
        <LoadError onRetry={() => void profile.refetch()} />
      ) : (
        <p className={`text-sm ${quietText}`}>{COPY.loading}</p>
      )}
    </div>
  );
}

/** Escape in a search field with text clears the field (SetupPagePicker). It does not close. */
function keepOpenForSearch(event: KeyboardEvent): void {
  const { target } = event;
  if (target instanceof HTMLInputElement && target.type === 'search' && target.value !== '') {
    event.preventDefault();
  }
}

export function PromptReviewDialog(props: PromptReviewDialogProps) {
  const { domainId, hostname, mode, searchConsoleAvailable, onClose } = props;
  const [guard, setGuard] = useState<CloseGuard>('none');
  const [asking, setAsking] = useState(false);
  const returnFocus = useReturnFocus();
  const requestClose = useCallback(() => {
    if (guard === 'none') onClose();
    else if (guard !== 'saving') setAsking(true);
  }, [guard, onClose]);
  const step: StepProps = { domainId, onGuard: setGuard, onCancel: requestClose, onClose };
  const waiting = guard === 'waiting';

  return (
    <Dialog open onOpenChange={(open) => !open && requestClose()}>
      <DialogContent
        onCloseAutoFocus={returnFocus}
        onEscapeKeyDown={keepOpenForSearch}
        className="flex max-h-[90dvh] w-[calc(100%-1.5rem)] flex-col gap-0 overflow-hidden rounded-lg p-0 sm:max-w-2xl"
      >
        {mode === 'setup' ? (
          <SetupFlow
            {...step}
            hostname={hostname}
            searchConsoleAvailable={searchConsoleAvailable}
          />
        ) : (
          <EditFlow {...step} />
        )}
        <AlertDialog open={asking} onOpenChange={setAsking}>
          <AlertDialogContent className="w-[calc(100%-1.5rem)] rounded-lg sm:max-w-md">
            <AlertDialogHeader>
              <AlertDialogTitle>{waiting ? COPY.stopTitle : COPY.discardTitle}</AlertDialogTitle>
              <AlertDialogDescription className={bodyText}>
                {waiting ? COPY.stopText : COPY.discardText}
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>{COPY.keepOpen}</AlertDialogCancel>
              <AlertDialogAction onClick={onClose}>{COPY.closeAnyway}</AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </DialogContent>
    </Dialog>
  );
}
