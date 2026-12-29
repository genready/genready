/**
 * One place of "Where to add your site": what AI cites there, for which prompts, and the
 * button that gets the plan. The cited links are always shown, never folded away.
 */
import { useState } from 'react';
import { Loader2 } from 'lucide-react';
import { isListenKind, type GapKind } from '@shared/aiGaps';
import type { CitedLink, GapPlace } from '@shared/aiGapTypes';
import { CARD_COPY as COPY } from '@/lib/ai-visibility-basics';
import {
  actionLabels,
  linkNoun,
  linkTitle,
  listenMeta,
  placeName,
  platformName,
  shortUrl,
} from '@/lib/gap-places';
import { SafeLink } from './safe-link';
import { bodyText, divider, quietText, secondaryButton, strongText } from './styles';

const PROMPTS_SHOWN = 3;

/** The color of each action: the left edge of a card and the line under its tab. */
export const KIND_COLOR: Record<GapKind, { edge: string; line: string }> = {
  platform: {
    edge: 'border-l-slate-500 dark:border-l-slate-400',
    line: 'border-slate-500 dark:border-slate-400',
  },
  article: {
    edge: 'border-l-blue-600 dark:border-l-blue-400',
    line: 'border-blue-600 dark:border-blue-400',
  },
  own_site: {
    edge: 'border-l-slate-900 dark:border-l-slate-100',
    line: 'border-slate-900 dark:border-slate-100',
  },
  // A listen card has the edge of the tab it sits in.
  listen_thread: {
    edge: 'border-l-slate-500 dark:border-l-slate-400',
    line: 'border-slate-500 dark:border-slate-400',
  },
  listen_topic: {
    edge: 'border-l-slate-900 dark:border-l-slate-100',
    line: 'border-slate-900 dark:border-slate-100',
  },
};

export interface GapCardProps {
  place: GapPlace;
  /** The place in its tab, from 1. */
  num: number;
  /** Why the button is disabled, as the id of the text that says it. */
  blockedBy: string | null;
  writing: boolean;
  onMake: () => void;
  onOpen: () => void;
  /** The client portal: no button to make a plan. The open button shows only when the place has a plan. */
  readOnly?: boolean;
}

function Prompts({ prompts }: { prompts: string[] }) {
  const [all, setAll] = useState(false);
  const more = prompts.length - PROMPTS_SHOWN;
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {(all ? prompts : prompts.slice(0, PROMPTS_SHOWN)).map((prompt) => (
        <span
          key={prompt}
          className={`break-words rounded-md bg-slate-100 px-2 py-0.5 text-sm dark:bg-slate-700 ${bodyText}`}
        >
          {prompt}
        </span>
      ))}
      {more > 0 && (
        <button
          type="button"
          aria-expanded={all}
          onClick={() => setAll(!all)}
          className="rounded px-1 py-0.5 max-md:min-h-11 text-sm font-medium text-blue-700 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 dark:text-blue-400"
        >
          {all ? COPY.fewerPrompts : COPY.morePrompts(more)}
        </button>
      )}
    </div>
  );
}

function Action({ place, blockedBy, writing, onMake, onOpen, readOnly }: GapCardProps) {
  const labels = actionLabels(place.kind, place.host);
  const { brief } = place;
  if (brief) {
    return (
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <button type="button" onClick={onOpen} className={secondaryButton}>
          {labels.open}
        </button>
        <span
          className={`text-sm font-medium ${brief.status === 'open' ? 'text-green-700 dark:text-green-400' : strongText}`}
        >
          {COPY.briefStatus[brief.status]}
        </span>
      </div>
    );
  }
  if (readOnly) return null;
  return (
    <button
      type="button"
      onClick={onMake}
      disabled={blockedBy !== null}
      aria-describedby={blockedBy ?? undefined}
      className={secondaryButton}
    >
      {writing && (
        <Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" aria-hidden />
      )}
      {writing ? COPY.writingBrief : labels.get}
    </button>
  );
}

function linksOf(place: GapPlace): CitedLink[] {
  if (place.kind === 'platform' || place.kind === 'listen_topic') return place.examples;
  return place.url ? [{ url: place.url, title: place.title }] : [];
}

/** The label of a Listen card: fresh this week, or a thread that AI already cites. */
function ListenLabel({ answers }: { answers: number }) {
  const fresh = answers === 0;
  return (
    <span
      data-label={fresh ? 'new' : 'cited'}
      className={`inline-flex w-fit items-center gap-1.5 rounded-full px-2 py-0.5 text-xs font-semibold ${
        fresh
          ? 'bg-emerald-50 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
          : 'bg-blue-50 text-blue-800 dark:bg-blue-950/60 dark:text-blue-300'
      }`}
    >
      <span
        aria-hidden
        className={`h-1.5 w-1.5 rounded-full ${fresh ? 'bg-emerald-600 dark:bg-emerald-400' : 'bg-primary dark:bg-blue-400'}`}
      />
      {fresh ? COPY.newThisWeek : COPY.aiCitesThread}
    </span>
  );
}

function Links({ place }: { place: GapPlace }) {
  const heading =
    place.kind === 'platform'
      ? COPY.examplesOn(linkNoun(place.host), platformName(place.host))
      : COPY.placeLink[place.kind];
  // Both borders, pulled out by 1px: the one on the outer edge of the card is clipped,
  // the other divides the two columns, side by side or one under the other.
  return (
    <div
      className={`-ml-px -mt-px flex min-w-0 flex-[1_1_18rem] flex-col gap-2 border-l border-t bg-slate-50 p-4 dark:bg-slate-800/60 ${divider}`}
    >
      <p className={`text-sm font-medium ${strongText}`}>{heading}</p>
      <ul role="list" className="list-none space-y-2 p-0 text-sm">
        {linksOf(place).map((link) => {
          const title = linkTitle(link.title, place.host);
          return (
            <li key={link.url} className="min-w-0">
              {title ? (
                <>
                  <SafeLink url={link.url}>{title}</SafeLink>
                  <p className={`text-xs [overflow-wrap:anywhere] ${quietText}`}>
                    {shortUrl(link.url)}
                  </p>
                </>
              ) : (
                <SafeLink url={link.url} label={shortUrl(link.url)} />
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

export function GapCard(props: GapCardProps) {
  const { place, num } = props;
  const listen = isListenKind(place.kind);
  return (
    <li
      className={`flex flex-wrap overflow-hidden rounded-lg border border-l-[3px] border-slate-200 dark:border-slate-700 ${KIND_COLOR[place.kind].edge}`}
    >
      <div className="flex min-w-0 flex-[1_1_18rem] flex-col gap-2 p-4">
        {listen && <ListenLabel answers={place.answers} />}
        <div className="flex items-baseline gap-2.5">
          <span
            data-num
            className={`min-w-[1.25rem] text-sm font-semibold tabular-nums ${quietText}`}
          >
            {num}
          </span>
          <span data-name className={`min-w-0 break-words font-semibold ${strongText}`}>
            {placeName(place)}
          </span>
        </div>
        {place.listen && (
          <p data-meta className={`text-sm tabular-nums ${quietText}`}>
            {listenMeta(place.listen)}
          </p>
        )}
        {place.note && (
          <p data-note className={`break-words text-sm ${bodyText}`}>
            {place.note}
          </p>
        )}
        {(!listen || place.answers > 0) && (
          <p className={`text-sm tabular-nums ${quietText}`}>
            {COPY.citedIn(place.answers, place.prompts.length)}
          </p>
        )}
        <Prompts prompts={place.prompts} />
        {!(props.readOnly && !place.brief) && (
          <div className="mt-1">
            <Action {...props} />
          </div>
        )}
      </div>
      <Links place={place} />
    </li>
  );
}
