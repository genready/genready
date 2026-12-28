import { useState } from 'react';

/**
 * The last value that was known. While `value` is undefined (still loading),
 * the menu keeps what it shows, so it does not change twice.
 */
export function useLastKnown<T>(value: T | undefined): T | undefined {
  const [known, setKnown] = useState(value);
  // Set during the render: with an effect, one frame would show the old value.
  if (value !== undefined && value !== known) setKnown(value);
  return value === undefined ? known : value;
}
