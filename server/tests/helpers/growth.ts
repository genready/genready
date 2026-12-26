import { expect } from 'vitest';

export const many = (n: number, part: (i: number) => string): string =>
  Array.from({ length: n }, (_, i) => part(i)).join('');

/** The fastest of three runs: a busy machine only makes a run slower. */
export async function fastest<T>(prepare: () => T, run: (input: T) => unknown): Promise<number> {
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

/** `inner` inside `depth` copies of the opening tags. The parser closes them. */
export const nested = (open: string, depth: number, inner: string): string =>
  `<!doctype html><html><body>${open.repeat(depth)}${inner}</body></html>`;

/**
 * The work depends on the text of a page, not on how deep the text nests: 400
 * levels against 25. A reader that reads the text at each level does 16 times
 * the work. The parser itself does a little more work for each level.
 */
export async function expectSameWork(
  prepare: (depth: number) => string,
  run: (html: string) => unknown,
): Promise<void> {
  const flat = await fastest(() => prepare(25), run);
  const deep = await fastest(() => prepare(400), run);
  expect(deep).toBeLessThan((flat + 5) * 6);
}
