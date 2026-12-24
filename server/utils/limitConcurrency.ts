/** Runs a task when one of the places is free. */
export type Limited = <T>(task: () => Promise<T>) => Promise<T>;

/**
 * At most `max` tasks run at the same time. The others wait in memory, in the order of the calls.
 * A task that throws frees its place too, and its error goes to its caller.
 */
export function limitConcurrency(max: number): Limited {
  let active = 0;
  const waiting: (() => void)[] = [];
  return async (task) => {
    // A task that ends gives its place to the first one that waits, so `active` stays the same.
    if (active >= max) await new Promise<void>((resolve) => waiting.push(resolve));
    else active++;
    try {
      return await task();
    } finally {
      const next = waiting.shift();
      if (next) next();
      else active--;
    }
  };
}
