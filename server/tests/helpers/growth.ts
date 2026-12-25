import { expect } from 'vitest';

export const many = (n: number, part: (i: number) => string): string =>
  Array.from({ length: n }, (_, i) => part(i)).join('');

/** The fastest of three runs: a busy machine only makes a run slower. */
async function fastest<T>(prepare: () => T, run: (input: T) => unknown): Promise<number> {
  let best = Infinity;
  for (let i = 0; i < 3; i++) {
    const input = prepare();
    const start = performance.now();
    await run(input);
    best = Math.min(best, performance.now() - start);
  }
  return best;
}

/**
 * The work grows with the size of the page, not with its square. The large
 * page is 8 times the small one: about 8 times the work, against 64 when each
 * element is compared with every other one. The limit of 30 leaves room for a
 * slow machine, and the 5 ms keep out the noise of the timer.
 */
export async function expectLinearGrowth<T>(
  prepare: (n: number) => T,
  run: (input: T) => unknown,
  small = 4_000,
): Promise<void> {
  const smallMs = await fastest(() => prepare(small), run);
  const largeMs = await fastest(() => prepare(small * 8), run);
  expect(largeMs).toBeLessThan((smallMs + 5) * 30);
}
