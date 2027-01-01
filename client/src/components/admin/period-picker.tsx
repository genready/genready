import { useState, type JSX } from 'react';
import { PERIODS } from '@shared/analyticsPeriod';
import { ownDates, periodDays, periodText, rangeOf, type Period } from '@/lib/analytics-period';

export const FIELD =
  'h-11 rounded-md border border-input bg-white px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring md:h-10';

interface PeriodPickerProps {
  period: Period;
  onChange: (period: Period) => void;
}

/** Two dates. Only a valid pair changes the numbers. */
function OwnDates({ period, onChange }: PeriodPickerProps) {
  const days = periodDays(period);
  const [dates, setDates] = useState({ from: days?.from ?? '', to: days?.to ?? '' });
  const isValid = periodDays(ownDates(dates.from, dates.to)) !== null;
  const change = (next: typeof dates) => {
    setDates(next);
    const wanted = ownDates(next.from, next.to);
    if (periodDays(wanted)) onChange(wanted);
  };
  return (
    <>
      <label className="flex items-center gap-2 text-sm">
        From
        <input
          type="date"
          className={FIELD}
          value={dates.from}
          onChange={(event) => change({ ...dates, from: event.target.value })}
        />
      </label>
      <label className="flex items-center gap-2 text-sm">
        To
        <input
          type="date"
          className={FIELD}
          value={dates.to}
          onChange={(event) => change({ ...dates, to: event.target.value })}
        />
      </label>
      {!isValid && (
        <p role="alert" className="text-sm text-red-600">
          Choose a first day that is not after the last day or after today.
        </p>
      )}
    </>
  );
}

/** The period of all numbers below it. */
export function PeriodPicker({ period, onChange }: PeriodPickerProps): JSX.Element {
  const range = rangeOf(period);
  const choose = (next: string) => {
    if (next !== 'custom') return onChange(`range=${next}`);
    // Starts with the days that the page shows now.
    const days = periodDays(period);
    const to = days?.to ?? '';
    onChange(ownDates(days?.from ?? to, to));
  };
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
      <label className="flex items-center gap-2 text-sm font-medium">
        Period
        <select
          className={`${FIELD} font-normal`}
          value={range}
          onChange={(event) => choose(event.target.value)}
        >
          {PERIODS.map(({ id, label }) => (
            <option key={id} value={id}>
              {label}
            </option>
          ))}
        </select>
      </label>
      {range === 'custom' ? (
        <OwnDates period={period} onChange={onChange} />
      ) : (
        <p className="text-sm text-slate-500">{periodText(period)}</p>
      )}
    </div>
  );
}
