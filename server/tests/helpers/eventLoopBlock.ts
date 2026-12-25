import { vi } from 'vitest';

/** Longer than a turn may last (MAX_TURN_MS in eventLoopTurns.ts). */
const SLOW_MS = 60;

/**
 * Runs `work` on a clock that stands still until `work` calls `spend`, so the
 * result does not depend on the speed of the machine. Each `spend` is one slow
 * check. Counts the checks, and the most checks in one turn of the event loop.
 */
export async function countChecksPerTurn(
  work: (spend: (item: string) => void) => Promise<unknown>,
): Promise<{ checks: number; mostPerTurn: number }> {
  let clock = 0;
  let turn = 0;
  let done = false;
  const itemsOfTurn = new Map<number, Set<string>>();
  const spies = [Date, performance].map((o) =>
    vi.spyOn(o as { now(): number }, 'now').mockImplementation(() => clock),
  );
  const count = () => {
    turn += 1;
    if (!done) setImmediate(count);
  };
  count();
  try {
    await work((item) => {
      clock += SLOW_MS;
      itemsOfTurn.set(turn, (itemsOfTurn.get(turn) ?? new Set()).add(item));
    });
  } finally {
    done = true;
    for (const spy of spies) spy.mockRestore();
  }
  const sizes = [...itemsOfTurn.values()].map((items) => items.size);
  return { checks: sizes.reduce((a, b) => a + b, 0), mostPerTurn: Math.max(0, ...sizes) };
}

/** A robots.txt with many rules. */
export const largeRobotsTxt = (rules = 2_300) =>
  `User-agent: *\n${Array(rules).fill('Disallow: /*a*b').join('\n')}`;

/** `count` different paths of about 1,000 characters. */
export const longPaths = (count: number) =>
  Array.from({ length: count }, (_, i) => `/${'a'.repeat(1_000)}${i}`);

/** A robots.txt whose one rule goes over the step limit on `path`, so a test gets there fast. */
export const COSTLY_RULE = {
  robotsTxt: `User-agent: *\nDisallow: /${'*a'.repeat(5_000)}b`,
  path: `/${'a'.repeat(5_000)}`,
};
