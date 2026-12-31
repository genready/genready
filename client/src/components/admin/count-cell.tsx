import type { JSX, ReactNode } from 'react';
import { MIN_FOR_PERCENT } from '@shared/analyticsEvents';

export const NUMBER_CELL = 'pl-4 text-right tabular-nums';

/** A number that opens the list behind it. An empty list is not worth a click. */
export function CountButton({
  count,
  label,
  onOpen,
  children = count,
}: {
  count: number;
  /** For a screen reader: what the list shows. */
  label?: string;
  onOpen?: () => void;
  children?: ReactNode;
}): JSX.Element {
  if (!onOpen || count === 0) return <>{children}</>;
  return (
    <button
      type="button"
      onClick={onOpen}
      title={label}
      className="rounded underline decoration-slate-400 underline-offset-2 hover:decoration-slate-900"
    >
      {children}
    </button>
  );
}

/** `3 of 8`. The percentage comes only when one account does not move it much. */
export function CountCell({
  k,
  n,
  label,
  onOpen,
}: {
  k: number;
  n: number;
  label?: string;
  onOpen?: () => void;
}): JSX.Element {
  const percent = n >= MIN_FOR_PERCENT ? ` (${Math.round((k / n) * 100)}%)` : '';
  return (
    <CountButton count={k} label={label} onOpen={onOpen}>
      {`${k} of ${n}${percent}`}
    </CountButton>
  );
}
