/**
 * One stored answer and its sources. The text, the prompt and the sources come
 * from outside: they are plain text, and only http and https URLs are links.
 */
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { useAiAnswer } from '@/hooks/use-ai-visibility';
import { COPY, ENGINE_LABELS, safeHttpUrl } from '@/lib/ai-visibility';
import { formatDay, plural } from '@/lib/search-console';
import type { AiEngine } from '@shared/aiTracking';
import type { AnswerView } from '@shared/aiVisibilityTypes';
import { bodyText, LoadError, quietText, strongText } from './ui';
import { useReturnFocus } from './use-return-focus';

export interface OpenAnswer {
  runId: string;
  engine: AiEngine;
  runDate: string;
  prompt: string;
}

interface AnswerDialogProps {
  domainId: string;
  answer: OpenAnswer;
  onClose: () => void;
}

function Source({ url, label }: { url: string; label: string | null }) {
  const href = safeHttpUrl(url);
  if (!href) return <span className="break-words">{label ?? url}</span>;
  return (
    <>
      <a
        href={href}
        target="_blank"
        rel="noopener noreferrer nofollow"
        className="break-words rounded font-medium text-blue-700 underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 dark:text-blue-300"
      >
        {label ?? new URL(href).hostname}
        <span className="sr-only"> (opens in a new tab)</span>
      </a>
      <span className={`block break-all text-xs ${quietText}`}>{url}</span>
    </>
  );
}

function AnswerBody({ answer }: { answer: AnswerView }) {
  if (answer.text === null) return <p className={bodyText}>{COPY.textExpired}</p>;
  if (answer.text === '') {
    return (
      <p className={bodyText}>{answer.engine === 'aioverview' ? COPY.noAioText : COPY.noText}</p>
    );
  }
  return (
    <p className={`max-w-prose whitespace-pre-wrap break-words ${strongText}`}>{answer.text}</p>
  );
}

function AnswerContent({ domainId, runId }: { domainId: string; runId: string }) {
  const { data, error, refetch } = useAiAnswer(domainId, runId);
  if (!data) {
    return error ? (
      <LoadError onRetry={() => void refetch()} />
    ) : (
      <p className={`text-sm ${quietText}`}>Loading the answer...</p>
    );
  }
  return (
    <div className="min-w-0 space-y-5 text-sm leading-relaxed">
      <AnswerBody answer={data} />
      {data.sources.length > 0 && (
        <div>
          <h3 className={`font-semibold ${strongText}`}>
            {plural(data.sources.length, 'source', 'sources')}
          </h3>
          <ol className="mt-2 list-decimal space-y-2 pl-6">
            {data.sources.map((s) => (
              <li key={`${s.position}-${s.url}`} className={bodyText}>
                <Source url={s.url} label={s.label} />
              </li>
            ))}
          </ol>
        </div>
      )}
    </div>
  );
}

export function AnswerDialog({ domainId, answer, onClose }: AnswerDialogProps) {
  const returnFocus = useReturnFocus();
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        onCloseAutoFocus={returnFocus}
        className="max-h-[85vh] w-[calc(100%-1.5rem)] grid-cols-[minmax(0,1fr)] overflow-y-auto rounded-lg sm:max-w-2xl"
      >
        <DialogHeader className="pr-6 text-left">
          <DialogTitle className="leading-snug">
            {ENGINE_LABELS[answer.engine]}, {formatDay(answer.runDate)}
          </DialogTitle>
          <DialogDescription className={`break-words ${bodyText}`}>
            {answer.prompt}
          </DialogDescription>
        </DialogHeader>
        <AnswerContent domainId={domainId} runId={answer.runId} />
      </DialogContent>
    </Dialog>
  );
}
