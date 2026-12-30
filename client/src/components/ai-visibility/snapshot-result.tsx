/** The answers of the free snapshot: one mark for each answer, filled when it names the brand. */
import { AI_ENGINES, SNAPSHOT_PROMPTS, type AiEngine } from '@shared/aiTracking';
import type { SnapshotView } from '@shared/aiVisibilityTypes';
import { ENGINE_LABELS, snapshotLine } from '@/lib/ai-visibility';
import { cn } from '@/lib/utils';
import { bodyText, divider, quietText, seriesColors, strongText } from './styles';

/** Decoration: the count beside it says the same in words. */
function Marks({ total, filled }: { total: number; filled: number }) {
  return (
    <span className={cn('flex gap-1.5', seriesColors)} aria-hidden="true">
      {Array.from({ length: total }, (_, i) => (
        <span
          key={i}
          className={cn(
            'h-3.5 w-3.5 rounded-[4px] border-2',
            i < filled
              ? 'border-[color:var(--aiv-named)] bg-[color:var(--aiv-named)]'
              : 'border-slate-300 dark:border-slate-600',
          )}
        />
      ))}
    </span>
  );
}

interface EngineRow {
  engine: AiEngine;
  answers: number;
  mentioned: number;
}

function EngineRows({
  rows,
  countOf,
}: {
  rows: EngineRow[];
  countOf?: (row: EngineRow) => string;
}) {
  return (
    <dl className="text-sm">
      {rows.map((row) => (
        <div
          key={row.engine}
          className={`flex items-center justify-between gap-4 border-b py-2.5 last:border-b-0 ${divider}`}
        >
          <dt className={bodyText}>{ENGINE_LABELS[row.engine]}</dt>
          <dd className={`flex items-center gap-3 font-medium tabular-nums ${strongText}`}>
            <Marks total={row.answers} filled={row.mentioned} />
            {countOf && <span className="min-w-12 text-right">{countOf(row)}</span>}
          </dd>
        </div>
      ))}
    </dl>
  );
}

/** Before the snapshot: the same rows with empty marks, so the result fills what the person saw. */
export function SnapshotPreview() {
  const rows = AI_ENGINES.map((engine) => ({ engine, answers: SNAPSHOT_PROMPTS, mentioned: 0 }));
  return <EngineRows rows={rows} />;
}

const countOf = ({ answers, mentioned }: EngineRow) =>
  answers > 0 ? `${mentioned} of ${answers}` : 'No answers';

export function SnapshotResult({ view }: { view: SnapshotView }) {
  return (
    <div className="px-5 py-5 sm:px-6 sm:py-6">
      <p className={`text-xl font-semibold ${strongText}`}>
        {snapshotLine(view.mentioned, view.answers)}
      </p>
      <div className="mt-5 grid gap-x-10 gap-y-6 md:grid-cols-2">
        <EngineRows rows={view.engines} countOf={countOf} />
        {view.prompts.length > 0 && (
          <div className="text-sm">
            <h3 className={quietText}>The prompts we asked</h3>
            <ul className={`mt-1 space-y-1.5 ${bodyText}`}>
              {view.prompts.map((prompt) => (
                <li key={prompt} className="break-words">
                  {prompt}
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </div>
  );
}
