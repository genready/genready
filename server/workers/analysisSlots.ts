/**
 * One budget for every page analysis in this process: single-page scans and
 * the pages of site analyses together.
 *
 * Each analysis holds a page's HTML, extracted text, embeddings and AI
 * responses in memory, and a long page can peak at 200-300 MB. Before this,
 * single scans were limited by counting reports in status 'processing', which
 * a job leaves within milliseconds, and site pages were not counted at all.
 * On 2026-10-06 nine parallel API scans, and on 2026-10-07 a site run, pushed
 * production past PM2's memory limit.
 *
 * Single scans come first: a person is usually watching one. Site pages may
 * hold at most `siteCapacity` places, so a single scan always finds room, and
 * a freed place goes to a queued single scan before a waiting site page.
 *
 * Per process by design: production runs one PM2 instance (ecosystem.config).
 */

export type SlotKind = 'single' | 'site';

export interface SlotPoolOptions {
  /** Analyses that may run at once, of either kind. */
  capacity: number;
  /** Of those, how many may be site-analysis pages. */
  siteCapacity: number;
  /**
   * Start one queued single scan, if there is one, in a place the pool has
   * already reserved for it. Resolves true when it started one. The started
   * job must call release('single') when it ends.
   */
  claimQueuedSingle: () => Promise<boolean>;
}

export interface SlotPool {
  /** A single scan: take a place now, or false (the caller queues the job). */
  tryAcquireSingle(): boolean;
  /** A site page: resolves once it holds a place. */
  acquireSite(): Promise<void>;
  release(kind: SlotKind): void;
  /** Give free places to queued work. Also run once at startup. */
  drain(): Promise<void>;
  readonly running: number;
  readonly siteRunning: number;
  readonly siteWaiting: number;
}

export function createSlotPool(options: SlotPoolOptions): SlotPool {
  const { capacity, siteCapacity, claimQueuedSingle } = options;
  let running = 0;
  let siteRunning = 0;
  const siteWaiters: (() => void)[] = [];
  let draining = false;
  let drainAgain = false;

  function startWaitingSitePage(): boolean {
    if (running >= capacity || siteRunning >= siteCapacity) return false;
    const next = siteWaiters.shift();
    if (!next) return false;
    running++;
    siteRunning++;
    next();
    return true;
  }

  async function claimSingle(): Promise<boolean> {
    running++; // reserved, so nothing else takes this place meanwhile
    let claimed = false;
    try {
      claimed = await claimQueuedSingle();
    } catch {
      // The queue lives in the database. If it cannot be read, serve the
      // in-memory site waiters rather than leaving the place idle.
    }
    if (!claimed) running--;
    return claimed;
  }

  async function drain(): Promise<void> {
    if (draining) {
      drainAgain = true;
      return;
    }
    draining = true;
    try {
      do {
        drainAgain = false;
        while (running < capacity) {
          if (await claimSingle()) continue;
          if (!startWaitingSitePage()) break;
        }
      } while (drainAgain);
    } finally {
      draining = false;
    }
  }

  return {
    tryAcquireSingle() {
      if (running >= capacity) return false;
      running++;
      return true;
    },

    acquireSite() {
      // While a drain runs, a queued single scan may be about to take the
      // free place, so join the queue instead of jumping it.
      if (
        !draining &&
        siteWaiters.length === 0 &&
        running < capacity &&
        siteRunning < siteCapacity
      ) {
        running++;
        siteRunning++;
        return Promise.resolve();
      }
      return new Promise<void>((resolve) => siteWaiters.push(resolve));
    },

    release(kind) {
      running = Math.max(0, running - 1);
      if (kind === 'site') siteRunning = Math.max(0, siteRunning - 1);
      void drain();
    },

    drain,

    get running() {
      return running;
    },
    get siteRunning() {
      return siteRunning;
    },
    get siteWaiting() {
      return siteWaiters.length;
    },
  };
}
