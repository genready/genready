import type { JSX } from 'react';
import type { SourceFilter } from '@/lib/analytics-source';
import { FIELD } from './period-picker';

interface SourcePickerProps {
  filter: SourceFilter;
  /** '' is all. */
  value: string;
  onChange: (value: string) => void;
}

/** Where the accounts or the visitors of all numbers below it come from. */
export function SourcePicker({ filter, value, onChange }: SourcePickerProps): JSX.Element {
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
      <label className="flex items-center gap-2 text-sm font-medium">
        Source
        <select
          className={`${FIELD} font-normal`}
          value={value}
          onChange={(event) => onChange(event.target.value)}
        >
          <option value="">All</option>
          {filter.options.map(({ id, label }) => (
            <option key={id} value={id}>
              {label}
            </option>
          ))}
        </select>
      </label>
      {value && <p className="text-sm text-slate-500">{filter.text(value)}</p>}
    </div>
  );
}
