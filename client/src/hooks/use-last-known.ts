import { useState } from 'react';

/**
 * The last value that was known. While `value` is undefined (still loading),
 * the menu keeps what it shows, so it does not change twice. With `of`, the last
 * value counts only for the same thing: another site starts without one.
 */
export function useLastKnown<T>(value: T | undefined, of?: string): T | undefined {
  const [known, setKnown] = useState({ value, of });
  const last = known.of === of ? known.value : undefined;
  const next = value === undefined ? last : value;
  // Set during the render: with an effect, one frame would show the old value.
  if (next !== known.value || of !== known.of) setKnown({ value: next, of });
  return next;
}
