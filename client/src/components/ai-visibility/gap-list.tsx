/**
 * "Where to add your site": the places that AI cites for the prompts of the site, where
 * the brand is missing. One tab for each action. The user picks a place and the server
 * writes a plan (a "brief" in the code). The plan opens in a dialog. Model text is always
 * rendered as text.
 */
import { useRef, useState, type KeyboardEvent } from 'react';
import { isListenKind, tabOf, type GapKind } from '@shared/aiGaps';
import type { GapPlace } from '@shared/aiGapTypes';
import { apiMessage, useCreateBrief, useGapList } from '@/hooks/use-ai-gaps';
import { isUnavailable } from '@/hooks/use-ai-visibility';
import { COPY } from '@/lib/ai-visibility';
import type { PlanSite } from '@shared/planText';
import { BriefDialog, type BriefPlace } from './brief-dialog';
import { GapCard, KIND_COLOR } from './gap-card';
import { YourBriefs } from './your-briefs';
import { bodyText, errorText, LoadError, Part, quietText, strongText } from './ui';

export const GAP_PANEL_ID = 'aiv-gaps-panel';
const LIMIT_ID = 'aiv-gaps-limit';
const WRITING_ID = 'aiv-gaps-writing';
/** The order of the tabs. */
export const TAB_ORDER: readonly GapKind[] = ['platform', 'article', 'own_site'];

export const gapTabId = (kind: GapKind) => `aiv-gaps-tab-${kind}`;

interface TabsProps {
  places: GapPlace[];
  selected: GapKind;
  onSelect: (kind: GapKind) => void;
}

/**
 * The tab list of the WAI-ARIA tabs pattern: arrows, Home and End move and select.
 * On a phone the 3 tabs share one row: a long label breaks into 2 lines, the count goes under it.
 */
export function GapTabs({ places, selected, onSelect }: TabsProps) {
  const refs = useRef<Partial<Record<GapKind, HTMLButtonElement | null>>>({});
  const move = (event: KeyboardEvent) => {
    const at = TAB_ORDER.indexOf(selected);
    const last = TAB_ORDER.length - 1;
    const to: Record<string, number> = {
      ArrowRight: at === last ? 0 : at + 1,
      ArrowLeft: at === 0 ? last : at - 1,
      Home: 0,
      End: last,
    };
    if (!(event.key in to)) return;
    event.preventDefault();
    const kind = TAB_ORDER[to[event.key]];
    onSelect(kind);
    refs.current[kind]?.focus();
  };
  return (
    <div
      role="tablist"
      aria-labelledby="aiv-gaps-heading"
      onKeyDown={move}
      className="mt-4 grid grid-cols-3 border-b border-slate-200 dark:border-slate-700 sm:flex sm:gap-1"
    >
      {TAB_ORDER.map((kind) => {
        const on = kind === selected;
        const count = places.filter((place) => tabOf(place.kind) === kind).length;
        return (
          <button
            key={kind}
            ref={(el) => {
              refs.current[kind] = el;
            }}
            type="button"
            role="tab"
            id={gapTabId(kind)}
            aria-selected={on}
            aria-controls={GAP_PANEL_ID}
            tabIndex={on ? 0 : -1}
            onClick={() => onSelect(kind)}
            className={`-mb-px flex min-h-11 flex-col items-center justify-between gap-1 rounded-t-md border-b-[3px] px-1 py-2 text-center text-[13px] leading-tight focus-visible:outline-none sm:flex-row sm:gap-2 sm:px-3 sm:py-0 sm:text-sm focus-visible:ring-2 focus-visible:ring-blue-500 ${
              on
                ? `font-semibold ${strongText} ${KIND_COLOR[kind].line}`
                : `border-transparent font-medium ${bodyText} hover:text-slate-900 dark:hover:text-slate-50`
            }`}
          >
            <span>{COPY.kindLabel[kind]}</span>
            <span
              className={`rounded-full px-2 text-xs font-semibold tabular-nums ${
                on
                  ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900'
                  : 'bg-slate-200 text-slate-700 dark:bg-slate-700 dark:text-slate-200'
              }`}
            >
              {count}
            </span>
          </button>
        );
      })}
    </div>
  );
}

interface OpenBrief {
  place: BriefPlace;
  briefId: string;
}

export interface GapListProps {
  domainId: string;
  /** The facts of the customer's site, for the hand-off of a plan to their AI. */
  site?: PlanSite;
}

export function GapList({ domainId, site }: GapListProps) {
  const { data, error, refetch } = useGapList(domainId);
  const create = useCreateBrief(domainId);
  const [open, setOpen] = useState<OpenBrief | null>(null);
  const [chosen, setChosen] = useState<GapKind | null>(null);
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

  const places = data?.places ?? [];
  const selected =
    chosen ?? TAB_ORDER.find((kind) => places.some((p) => tabOf(p.kind) === kind)) ?? TAB_ORDER[0];
  // Listen cards show first in their tab. The sort is stable, so the rank order stays inside each group.
  const shown = places
    .filter((place) => tabOf(place.kind) === selected)
    .sort((a, b) => Number(isListenKind(b.kind)) - Number(isListenKind(a.kind)));
  const writingKey = create.isPending ? create.variables : null;
  const noneLeft = data?.briefsLeft === 0;
  const blockedBy = create.isPending ? WRITING_ID : noneLeft ? LIMIT_ID : null;

  return (
    <Part>
      <section aria-labelledby="aiv-gaps-heading">
        <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-2">
          <div className="min-w-0 flex-[1_1_20rem]">
            <h3 id="aiv-gaps-heading" className={`font-semibold ${strongText}`}>
              {COPY.gapsTitle}
            </h3>
            <p className={`mt-1 max-w-prose text-sm ${bodyText}`}>{COPY.gapsIntro}</p>
          </div>
          {data && data.briefsLeft !== null && (
            <p className={`text-sm font-medium tabular-nums ${strongText}`}>
              {COPY.briefsLeft(data.briefsLeft, data.monthLabel)}
            </p>
          )}
        </div>
        {data ? (
          <>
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
            {places.length === 0 ? (
              <p className={`mt-4 text-sm ${bodyText}`}>{COPY.gapsEmpty}</p>
            ) : (
              <>
                <GapTabs places={places} selected={selected} onSelect={setChosen} />
                <div
                  role="tabpanel"
                  id={GAP_PANEL_ID}
                  aria-labelledby={gapTabId(selected)}
                  className="mt-3"
                >
                  <p className={`text-sm ${bodyText}`}>
                    {shown.length === 0 ? COPY.kindEmpty : COPY.kindIntro[selected]}
                  </p>
                  {shown.length > 0 && (
                    <ol role="list" className="mt-3 list-none space-y-3 p-0">
                      {shown.map((place, index) => (
                        <GapCard
                          key={place.placeKey}
                          place={place}
                          num={index + 1}
                          blockedBy={blockedBy}
                          writing={writingKey === place.placeKey}
                          onMake={() => make(place)}
                          onOpen={() => place.brief && setOpen({ place, briefId: place.brief.id })}
                        />
                      ))}
                    </ol>
                  )}
                </div>
              </>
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
          site={site}
          onClose={() => setOpen(null)}
        />
      )}
    </Part>
  );
}
