/**
 * A small in-process limit on concurrent work. The server is one process, so
 * memory is enough. A caller above the limit waits in order, and the waiting
 * is bounded by the request timeout of the caller, not by the gate.
 */
export interface Gate {
  run<T>(fn: () => Promise<T>): Promise<T>;
}

export function createGate(max: number): Gate {
  let active = 0;
  const waiting: (() => void)[] = [];

  const release = (): void => {
    const next = waiting.shift();
    // The slot goes straight to the next caller, so `active` stays the same.
    if (next) next();
    else active -= 1;
  };

  return {
    async run<T>(fn: () => Promise<T>): Promise<T> {
      if (active < max) active += 1;
      else await new Promise<void>((resolve) => waiting.push(resolve));
      try {
        return await fn();
      } finally {
        release();
      }
    },
  };
}
