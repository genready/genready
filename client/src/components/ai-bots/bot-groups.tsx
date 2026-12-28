/** How often each bot read a page, in 4 groups that are always in the same place. */
import type { AiBotLine, AiBotView } from '@shared/aiBotTypes';
import { COPY, GROUP_TITLES, groupsCaption, lineParts } from '@/lib/ai-bots';
import { formatCount } from '@shared/numberText';
import { bodyText, divider, linkClass, quietText, strongText } from '../ai-visibility/styles';

interface BotGroupsProps {
  groups: AiBotView['groups'];
  estimated: boolean;
  busy: boolean;
  onUndo: (bot: string) => void;
}

/** The text is `lineText`, with a stronger count. */
function BotLine({ line }: { line: AiBotLine }) {
  const { label, count, note } = lineParts(line);
  // Refusals that nobody chose and errors stand out. A block that the owner chose is quiet.
  const isProblem = line.block === 'none';
  return (
    <span className="tabular-nums">
      {label}
      {count !== null && (
        <>
          {' '}
          <span className={`font-semibold ${strongText}`}>{formatCount(count)}</span>
        </>
      )}
      {note && (
        <>
          {' '}
          <span
            className={isProblem ? 'font-medium text-amber-800 dark:text-amber-300' : quietText}
          >
            {note}
          </span>
        </>
      )}
    </span>
  );
}

function GroupLines({
  bots,
  busy,
  onUndo,
}: { bots: AiBotLine[] } & Omit<BotGroupsProps, 'groups' | 'estimated'>) {
  if (bots.length === 0) return <span className={quietText}>{COPY.groupEmpty}</span>;
  return (
    <ul className="flex flex-wrap gap-x-2 gap-y-1">
      {bots.map((line) => (
        <li
          key={line.bot}
          className="after:ml-2 after:text-slate-300 after:content-['·'] last:after:hidden dark:after:text-slate-600"
        >
          <BotLine line={line} />
          {line.block === 'intentional' && (
            <>
              {' '}
              <button
                type="button"
                onClick={() => !busy && onUndo(line.bot)}
                aria-disabled={busy}
                aria-label={`${COPY.undo}: ${line.bot} blocked on purpose`}
                className={`${linkClass} max-md:min-h-11 max-md:min-w-11 font-medium aria-disabled:opacity-60`}
              >
                {COPY.undo}
              </button>
            </>
          )}
        </li>
      ))}
    </ul>
  );
}

export function BotGroups({ groups, estimated, busy, onUndo }: BotGroupsProps) {
  return (
    <>
      <p id="ai-bots-groups-caption" className={`text-sm ${quietText}`}>
        {groupsCaption(estimated)}
      </p>
      <dl aria-labelledby="ai-bots-groups-caption" className="mt-2 text-sm">
        {GROUP_TITLES.map(({ group, title }) => (
          <div
            key={group}
            className={`gap-x-4 border-t py-2.5 first:border-t-0 last:pb-0 sm:grid sm:grid-cols-[11rem_1fr] ${divider}`}
          >
            <dt className={`font-medium ${strongText}`}>{title}</dt>
            <dd className={`mt-0.5 min-w-0 sm:mt-0 ${bodyText}`}>
              <GroupLines
                bots={groups.find((g) => g.group === group)?.bots ?? []}
                busy={busy}
                onUndo={onUndo}
              />
            </dd>
          </div>
        ))}
      </dl>
    </>
  );
}
