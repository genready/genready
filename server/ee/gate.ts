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

/** A gate for each key, made on first use and forgotten when its last job ends. */
export interface KeyedGate {
  run<T>(key: string, fn: () => Promise<T>): Promise<T>;
  /** The keys with a running or waiting job. For the tests. */
  size(): number;
}

export function createKeyedGate(max: number): KeyedGate {
  const gates = new Map<string, { gate: Gate; jobs: number }>();
  return {
    async run<T>(key: string, fn: () => Promise<T>): Promise<T> {
      let entry = gates.get(key);
      if (!entry) {
        entry = { gate: createGate(max), jobs: 0 };
        gates.set(key, entry);
      }
      entry.jobs += 1;
      try {
        return await entry.gate.run(fn);
      } finally {
        entry.jobs -= 1;
        if (entry.jobs === 0) gates.delete(key);
      }
    },
    size: () => gates.size,
  };
}

/**
 * One run for each key at a time: a caller that comes while the run of its key
 * is not done gets the result (or the error) of that run. The next caller
 * after the end starts a new run.
 */
export interface SingleFlight<T> {
  run(key: string, fn: () => Promise<T>): Promise<T>;
  /** The keys with a run that is not done. For the tests. */
  size(): number;
}

export function createSingleFlight<T>(): SingleFlight<T> {
  const flights = new Map<string, Promise<T>>();
  return {
    run(key: string, fn: () => Promise<T>): Promise<T> {
      const running = flights.get(key);
      if (running) return running;
      const flight = fn().finally(() => flights.delete(key));
      flights.set(key, flight);
      return flight;
    },
    size: () => flights.size,
  };
}
