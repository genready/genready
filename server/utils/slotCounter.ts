/**
 * Bounded concurrency counter for expensive request handlers.
 * Per-process by design: with pm2 cluster ×2 the effective global cap
 * is max × instances, which is acceptable for a soft backpressure limit.
 */
export function createSlotCounter(max: number) {
  let active = 0;
  return {
    tryAcquire(): boolean {
      if (active >= max) return false;
      active++;
      return true;
    },
    release(): void {
      active = Math.max(0, active - 1);
    },
    active(): number {
      return active;
    },
  };
}
