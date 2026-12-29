/** The numbers of the newest week: all engines, one row per engine, and the brand prompts apart. */
import type { EngineWeek, WeekView } from '@shared/aiVisibilityTypes';
import {
  brandedLine,
  ENGINE_LABELS,
  formatPct,
  headline,
  sampleLine,
} from '@/lib/ai-visibility-basics';
import { bodyText, divider, quietText, seriesColors, strongText } from './styles';

function PctCell({ pct, color }: { pct: number | null; color: string }) {
  return (
    <td className="py-2.5 pl-4 align-top">
      <div className="flex items-center justify-end gap-3 sm:justify-start">
        <span className={`w-10 text-right font-medium sm:text-left tabular-nums ${strongText}`}>
          {formatPct(pct)}
        </span>
        <span
          className="hidden h-1.5 flex-1 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-700 sm:block"
          aria-hidden
        >
          <span
            className="block h-full rounded-full"
            style={{ width: `${pct ?? 0}%`, backgroundColor: color }}
          />
        </span>
      </div>
    </td>
  );
}

function EngineRow({ row }: { row: EngineWeek }) {
  return (
    <tr className={`border-t ${divider}`}>
      <th scope="row" className={`py-2.5 text-left font-normal ${bodyText}`}>
        {ENGINE_LABELS[row.engine]}
        {row.aioPresentPct !== null && (
          <span className={`block text-xs ${quietText}`}>
            Shown in {formatPct(row.aioPresentPct)} of searches
          </span>
        )}
      </th>
      <PctCell pct={row.mentionedPct} color="var(--aiv-named)" />
      <PctCell pct={row.citedPct} color="var(--aiv-cited)" />
    </tr>
  );
}

export function VisibilityHeadline({ week, hostname }: { week: WeekView; hostname: string }) {
  return (
    <div className={seriesColors}>
      <p className={`text-2xl font-semibold leading-tight ${strongText}`}>{headline(week)}</p>
      <p className={`mt-1 ${bodyText}`}>{sampleLine(week)}</p>
      <p className={`mt-3 ${bodyText}`}>
        <span className={`text-lg font-semibold ${strongText}`}>
          Cited in {formatPct(week.citedPct)}
        </span>{' '}
        <span className="break-words">with a link to {hostname}</span>
      </p>

      <table className="mt-5 w-full text-sm sm:table-fixed">
        <thead>
          <tr className={`text-left text-xs ${quietText}`}>
            <th scope="col" className="pb-1.5 font-medium">
              Engine
            </th>
            <th scope="col" className="pb-1.5 pl-4 text-right font-medium sm:text-left">
              Named
            </th>
            <th scope="col" className="pb-1.5 pl-4 text-right font-medium sm:text-left">
              Cited
            </th>
          </tr>
        </thead>
        <tbody>
          {week.engines.map((row) => (
            <EngineRow key={row.engine} row={row} />
          ))}
        </tbody>
      </table>
      {week.branded && <p className={`mt-3 text-xs ${quietText}`}>{brandedLine(week.branded)}</p>}
    </div>
  );
}
