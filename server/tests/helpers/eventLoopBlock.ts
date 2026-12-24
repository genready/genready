/** Runs `work` and gives the longest time in ms that the event loop had no turn. */
export async function longestBlock(work: () => Promise<unknown>): Promise<number> {
  let longest = 0;
  let last = performance.now();
  let done = false;
  const tick = () => {
    const now = performance.now();
    longest = Math.max(longest, now - last);
    last = now;
    if (!done) setImmediate(tick);
  };
  setImmediate(tick);
  await work();
  await new Promise((resolve) => setImmediate(resolve));
  done = true;
  return longest;
}

/** A robots.txt with many rules, near the limit of what one check may cost. */
export const largeRobotsTxt = (rules = 2_300) =>
  `User-agent: *\n${Array(rules).fill('Disallow: /*a*b').join('\n')}`;

/** `count` different paths of about 1,000 characters. */
export const longPaths = (count: number) =>
  Array.from({ length: count }, (_, i) => `/${'a'.repeat(1_000)}${i}`);
