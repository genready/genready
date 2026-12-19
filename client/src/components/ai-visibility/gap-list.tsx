/**
 * "Where AI looks": the ranked places that AI cites for the prompts of the site,
 * where the brand is missing. The user picks a place and the server writes a
 * brief. The brief opens in a dialog. Model text is always rendered as text.
 */
import { useRef, useState } from 'react';
import { Loader2 } from 'lucide-react';
import type { GapPlace } from '@shared/aiGapTypes';
import { apiMessage, useCreateBrief, useGapList } from '@/hooks/use-ai-gaps';
import { isUnavailable } from '@/hooks/use-ai-visibility';
import { COPY, urlLabel } from '@/lib/ai-visibility';
import { BriefDialog, type BriefPlace } from './brief-dialog';
import { YourBriefs } from './your-briefs';
import {
  bodyText,
  divider,
  errorText,
  LoadError,
  Part,
  primaryButton,
  quietText,
  SafeLink,
  secondaryButton,
  strongText,
} from './ui';

const LIMIT_ID = 'aiv-gaps-limit';
const WRITING_ID = 'aiv-gaps-writing';
const PROMPTS_SHOWN = 3;
const HOST_PREFIX = 'host:';

/** The key says what the place is: `host:<host>` is a platform, any other key is a URL. */
function placeOf(place: GapPlace): { host: string; url: string | null } {
  const { placeKey } = place;
  return placeKey.startsWith(HOST_PREFIX)
    ? { host: placeKey.slice(HOST_PREFIX.length), url: null }
    : { host: place.host, url: placeKey };
}

interface RowProps {
  place: GapPlace;
  /** Why the button is disabled, as the id of the text that says it. */
  blockedBy: string | null;
  writing: boolean;
  onMake: () => void;
  onOpen: () => void;
}

function PlaceName({ place }: { place: GapPlace }) {
  const { host, url } = placeOf(place);
  return (
    <>
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <span className={`min-w-0 break-words font-semibold ${strongText}`}>
          {url ? <SafeLink url={url}>{place.title ?? urlLabel(url)}</SafeLink> : host}
        </span>
        <span
          className={`rounded-md bg-slate-100 px-2 py-0.5 text-xs font-medium dark:bg-slate-700 ${bodyText}`}
        >
          {COPY.kindLabel[place.kind]}
        </span>
      </div>
      {url && <p className={`break-all text-sm ${quietText}`}>{host}</p>}
    </>
  );
}

function PromptLines({ prompts }: { prompts: string[] }) {
  const more = prompts.length - PROMPTS_SHOWN;
  return (
    <ul className={`mt-2 space-y-0.5 text-sm ${bodyText}`}>
      {prompts.slice(0, PROMPTS_SHOWN).map((prompt) => (
        <li key={prompt} className="break-words">
          {prompt}
        </li>
      ))}
      {more > 0 && <li className={quietText}>{COPY.morePrompts(more)}</li>}
    </ul>
  );
}

function Examples({ urls }: { urls: string[] }) {
  if (urls.length === 0) return null;
  return (
    <details className="mt-2 text-sm">
      <summary className="cursor-pointer rounded font-medium text-blue-700 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 dark:text-blue-400">
        {COPY.showExamples(urls.length)}
      </summary>
      <ul className="mt-2 space-y-1 pl-4">
        {urls.map((url) => (
          <li key={url}>
            <SafeLink url={url} />
          </li>
        ))}
      </ul>
    </details>
  );
}

function Action({ place, blockedBy, writing, onMake, onOpen }: RowProps) {
  const { brief } = place;
  if (brief) {
    return (
      <div className="flex flex-wrap items-center gap-2 sm:justify-end">
        <span className={`text-sm font-medium ${strongText}`}>
          {COPY.briefStatus[brief.status]}
        </span>
        <button type="button" onClick={onOpen} className={secondaryButton}>
          {COPY.viewBrief}
        </button>
      </div>
    );
  }
  return (
    <button
      type="button"
      onClick={onMake}
      disabled={blockedBy !== null}
      aria-describedby={blockedBy ?? undefined}
      className={primaryButton}
    >
      {writing && (
        <Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" aria-hidden />
      )}
      {writing ? COPY.writingBrief : COPY.makeBrief}
    </button>
  );
}

function Row(props: RowProps) {
  const { place } = props;
  return (
    <li
      className={`grid grid-cols-[2rem_minmax(0,1fr)] gap-x-3 gap-y-3 border-t py-4 first:border-t-0 sm:grid-cols-[2.5rem_minmax(0,1fr)_auto] ${divider}`}
    >
      <span className="text-right text-2xl font-semibold leading-tight tabular-nums text-blue-700 dark:text-blue-300">
        {place.rank}
      </span>
      <div className="min-w-0">
        <PlaceName place={place} />
        <PromptLines prompts={place.prompts} />
        <p className={`mt-2 text-sm tabular-nums ${quietText}`}>{COPY.citedIn(place.answers)}</p>
        {place.kind === 'platform' && <Examples urls={place.exampleUrls} />}
      </div>
      <div className="col-start-2 sm:col-start-3 sm:row-start-1">
        <Action {...props} />
      </div>
    </li>
  );
}

interface OpenBrief {
  place: BriefPlace;
  briefId: string;
}

export function GapList({ domainId }: { domainId: string }) {
  const { data, error, refetch } = useGapList(domainId);
  const create = useCreateBrief(domainId);
  const [open, setOpen] = useState<OpenBrief | null>(null);
  // isPending reaches the buttons one render later, so a double click needs its own lock.
  const busy = useRef(false);

  if (isUnavailable(error)) return null;

  const make = (place: GapPlace) => {
    if (busy.current) return;
    busy.current = true;
    create.mutate(place.placeKey, {
      onSuccess: (view) => setOpen({ place, briefId: view.id }),
      onSettled: () => {
        busy.current = false;
      },
    });
  };

  const writingKey = create.isPending ? create.variables : null;
  const noneLeft = data !== undefined && data.briefsLeft <= 0;
  const blockedBy = create.isPending ? WRITING_ID : noneLeft ? LIMIT_ID : null;

  return (
    <Part>
      <section aria-labelledby="aiv-gaps-heading">
        <h3 id="aiv-gaps-heading" className={`font-semibold ${strongText}`}>
          {COPY.gapsTitle}
        </h3>
        <p className={`mt-1 max-w-prose text-sm ${bodyText}`}>{COPY.gapsIntro}</p>
        {data ? (
          <>
            <p className={`mt-3 text-sm font-medium tabular-nums ${strongText}`}>
              {COPY.briefsLeft(data.briefsLeft, data.monthLabel)}
            </p>
            {noneLeft && (
              <p id={LIMIT_ID} className={`mt-1 text-sm ${bodyText}`}>
                {COPY.noBriefsLeft}
              </p>
            )}
            <p
              id={WRITING_ID}
              role="status"
              className={`text-sm ${quietText} ${create.isPending ? 'mt-1' : ''}`}
            >
              {create.isPending ? COPY.writingBriefHint : ''}
            </p>
            {create.error && !create.isPending && (
              <p role="alert" className={`mt-1 ${errorText}`}>
                {apiMessage(create.error, COPY.briefFailed)}
              </p>
            )}
            {data.places.length === 0 ? (
              <p className={`mt-4 text-sm ${bodyText}`}>{COPY.gapsEmpty}</p>
            ) : (
              <ol role="list" className="mt-3 list-none p-0">
                {data.places.map((place) => (
                  <Row
                    key={place.placeKey}
                    place={place}
                    blockedBy={blockedBy}
                    writing={writingKey === place.placeKey}
                    onMake={() => make(place)}
                    onOpen={() => place.brief && setOpen({ place, briefId: place.brief.id })}
                  />
                ))}
              </ol>
            )}
            <YourBriefs
              briefs={data.briefs}
              onOpen={(brief) => setOpen({ place: brief, briefId: brief.id })}
            />
          </>
        ) : error ? (
          <div className="mt-3">
            <LoadError onRetry={() => void refetch()} />
          </div>
        ) : (
          <p className={`mt-3 text-sm ${quietText}`}>{COPY.loading}</p>
        )}
      </section>
      {open && (
        <BriefDialog
          domainId={domainId}
          place={open.place}
          briefId={open.briefId}
          onClose={() => setOpen(null)}
        />
      )}
    </Part>
  );
}
