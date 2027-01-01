import type { JSX } from 'react';
import { MIN_FOR_PERCENT } from '@shared/analyticsEvents';

export interface BarRow {
  id: string;
  label: string;
  value: number;
  /** The group that `value` is a part of: a light bar behind the strong one. */
  total?: number;
  /** Instead of the number at the end of the bar. */
  text?: string;
  /** Opens the list behind the number. */
  onOpen?: () => void;
}

/** `3 of 8`. The percentage comes only when one account does not move it much. */
export function partText(k: number, n: number): string {
  const percent = n >= MIN_FOR_PERCENT ? ` (${Math.round((k / n) * 100)}%)` : '';
  return `${k} of ${n}${percent}`;
}

const ROW =
  'grid w-full gap-x-4 gap-y-1 rounded px-2 py-1.5 text-left text-sm sm:grid-cols-[minmax(0,min(15rem,40%))_minmax(0,1fr)] sm:items-center';

const textOf = ({ value, total, text }: BarRow): string =>
  text ?? (total === undefined ? String(value) : partText(value, total));

interface BarProps {
  row: BarRow;
  /** The longest bar, and the characters of the longest text. */
  max: number;
  textLength: number;
}

function Bar({ row, max, textLength }: BarProps) {
  const { value, total = value } = row;
  return (
    <>
      <span className={row.onOpen && 'underline decoration-slate-400 underline-offset-2'}>
        {row.label}
      </span>
      <span className="flex items-center gap-2">
        <span
          aria-hidden="true"
          className="h-4 shrink-0 overflow-hidden rounded-r bg-[#cce3fd]"
          // The rest of the line is for the text at the end of the longest bar.
          style={{ width: `calc((100% - ${textLength + 2}ch) * ${total / max})` }}
        >
          <span
            className="block h-full rounded-r bg-[#257de0]"
            style={{ width: total === 0 ? 0 : `${(value / total) * 100}%` }}
          />
        </span>
        <span className="whitespace-nowrap tabular-nums">{textOf(row)}</span>
      </span>
    </>
  );
}

/** One bar for each row, all on one scale, with the number at its end. */
export function BarList({ rows, label }: { rows: BarRow[]; label: string }): JSX.Element {
  const max = Math.max(1, ...rows.map(({ value, total = value }) => total));
  const textLength = Math.max(0, ...rows.map((row) => textOf(row).length));
  const size = { max, textLength };
  return (
    <ul aria-label={label} className="-mx-2">
      {rows.map((row) => (
        <li key={row.id}>
          {row.onOpen && row.value > 0 ? (
            <button
              type="button"
              onClick={row.onOpen}
              title={`Show the accounts: ${row.label}`}
              className={`${ROW} hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring`}
            >
              <Bar row={row} {...size} />
            </button>
          ) : (
            <div className={ROW}>
              <Bar row={{ ...row, onOpen: undefined }} {...size} />
            </div>
          )}
        </li>
      ))}
    </ul>
  );
}
