const tails = new Map<string, Promise<unknown>>();

/**
 * Runs fn after every earlier call with the same key has settled, so a limit
 * check and the insert it allows cannot interleave with a parallel request.
 * In-process only: the app runs as one PM2 fork (never cluster mode).
 */
export async function withKeyLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const run = (tails.get(key) ?? Promise.resolve()).then(fn);
  const tail = run.catch(() => {});
  tails.set(key, tail);
  try {
    return await run;
  } finally {
    if (tails.get(key) === tail) tails.delete(key);
  }
}
