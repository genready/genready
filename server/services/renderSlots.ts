/**
 * Page slots for the headless browser: at most `max` renders at once, and a
 * render that waits longer than `acquireTimeoutMs` gives up.
 *
 * A waiter that gives up leaves the queue. Before this, it stayed queued, took
 * the next free slot after its caller had gone, and never gave it back. Two
 * such timeouts left no slot, and every later render failed until a restart.
 */

export interface RenderSlots {
  /** Resolves with the release function once a slot is held. */
  acquire(): Promise<() => void>;
  readonly inflight: number;
  readonly waiting: number;
}

export function createRenderSlots(options: { max: number; acquireTimeoutMs: number }): RenderSlots {
  const { max, acquireTimeoutMs } = options;
  let inflight = 0;
  const queue: Array<() => void> = [];

  function take(): () => void {
    inflight++;
    let released = false;
    return () => {
      if (released) return;
      released = true;
      inflight--;
      // The freed slot goes to the longest waiter.
      queue.shift()?.();
    };
  }

  return {
    acquire(): Promise<() => void> {
      if (inflight < max) return Promise.resolve(take());
      return new Promise((resolve, reject) => {
        const waiter = (): void => {
          clearTimeout(timer);
          resolve(take());
        };
        const timer = setTimeout(() => {
          const index = queue.indexOf(waiter);
          if (index >= 0) queue.splice(index, 1);
          reject(new Error(`Timeout: acquirePage exceeded ${acquireTimeoutMs}ms`));
        }, acquireTimeoutMs);
        queue.push(waiter);
      });
    },
    get inflight() {
      return inflight;
    },
    get waiting() {
      return queue.length;
    },
  };
}
