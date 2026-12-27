/**
 * How long a job on a real database takes, without the distance to it. A query
 * costs one round trip, and that depends on where the test computer is: 356
 * queries took 1.3 s near the database and 10.1 s far from it.
 *
 * Queries overlap, so "queries x round trip" is more than the time that they
 * cost, and it would hide a slow job. This clock counts the first round trip
 * of each query as distance, and removes only the time in which every query
 * that ran was in that part. A slow query and slow code stay in the result.
 */
type Interval = readonly [start: number, end: number];

/** The time that at least one of the intervals covers. */
function covered(intervals: Interval[]): number {
  let total = 0;
  let until = -Infinity;
  for (const [start, end] of [...intervals].sort((a, b) => a[0] - b[0])) {
    if (end <= until) continue;
    total += end - Math.max(start, until);
    until = end;
  }
  return total;
}

export class QueryClock {
  count = 0;
  /** The most queries at the same time. Each one holds a connection. */
  peak = 0;
  private inFlight = 0;
  private readonly queries: Interval[] = [];

  async run<T>(query: () => Promise<T>): Promise<T> {
    const started = performance.now();
    this.count += 1;
    this.inFlight += 1;
    this.peak = Math.max(this.peak, this.inFlight);
    try {
      return await query();
    } finally {
      this.inFlight -= 1;
      this.queries.push([started, performance.now()]);
    }
  }

  /** `totalMs` of the job, without the round trips of its queries. */
  withoutDistance(totalMs: number, roundTripMs: number): number {
    const work = this.queries.map(([start, end]): Interval => [
      Math.min(start + roundTripMs, end),
      end,
    ]);
    return totalMs - (covered(this.queries) - covered(work));
  }
}

/** The fastest of a few empty queries: a slow one would make the distance too long. */
export async function measureRoundTrip(emptyQuery: () => Promise<unknown>): Promise<number> {
  let fastest = Infinity;
  for (let i = 0; i < 6; i += 1) {
    const started = performance.now();
    await emptyQuery();
    fastest = Math.min(fastest, performance.now() - started);
  }
  return fastest;
}
