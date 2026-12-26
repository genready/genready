/**
 * One place for very large pages.
 *
 * A page with megabytes of HTML, or with very many elements, takes many times
 * the memory and the time of a normal one. So only one scan of such a page
 * runs at a time. A scan learns the size of its page after the download. When
 * the place is taken, it gives up its analysis place and goes back into the
 * line, so that a normal scan never waits for it. It holds nothing while it
 * waits, not even the page, and downloads the page again when its turn comes.
 *
 * Per process, as the analysis places (analysisSlots.ts). After a restart the
 * scans learn the sizes again.
 */

/** 1 MB of HTML. */
export const LARGE_PAGE_CHARS = 1_000_000;
/**
 * Start tags, end tags and comments. A usual page of 1 MB has about 10,000.
 * The work of a scan grows more with the elements than with the text.
 */
export const LARGE_PAGE_TAGS = 60_000;

/** True when the page is too large to run next to another one of its kind. */
export function isLargePage(html: string): boolean {
  if (html.length > LARGE_PAGE_CHARS) return true;
  let tags = 0;
  for (let at = html.indexOf('<'); at !== -1; at = html.indexOf('<', at + 1))
    if (++tags > LARGE_PAGE_TAGS) return true;
  return false;
}

/** The scan has to wait until the scan of another large page ends. */
export class LargePageWait extends Error {
  constructor() {
    super('Another very large page is scanned now');
    this.name = 'LargePageWait';
  }
}

/** No scan waits longer than this: the line fails a scan after 30 minutes. */
const FORGET_MS = 60 * 60_000;

export interface LargePagePlace {
  /** Takes the place for a scan, or false when another scan has it. */
  tryTake(jobId: string): boolean;
  /** Gives the place back. Does nothing when the scan does not have it. */
  release(jobId: string): void;
  /** Remembers that the page of this scan is large, for its next start. */
  waitFor(jobId: string): void;
  /** True for a scan that cannot start now: its page is large, and the place is taken. */
  mustWait(jobId: string): boolean;
  /** True for a scan that needs the place when it starts. */
  isKnown(jobId: string): boolean;
  /** True while a scan has the place. */
  readonly isTaken: boolean;
  /** Resolves when the place is free. It can be taken again before the caller runs. */
  whenFree(): Promise<void>;
}

export function createLargePagePlace(): LargePagePlace {
  let holder: string | null = null;
  const waiting = new Map<string, number>();
  let wakeUps: (() => void)[] = [];
  return {
    tryTake(jobId) {
      if (holder !== null && holder !== jobId) return false;
      holder = jobId;
      waiting.delete(jobId);
      return true;
    },
    release(jobId) {
      if (holder !== jobId) return;
      holder = null;
      const all = wakeUps;
      wakeUps = [];
      for (const wakeUp of all) wakeUp();
    },
    waitFor(jobId) {
      // A scan that was cancelled or failed in the line never comes back.
      for (const [id, since] of waiting) if (Date.now() - since > FORGET_MS) waiting.delete(id);
      waiting.set(jobId, Date.now());
    },
    mustWait: (jobId) => holder !== null && holder !== jobId && waiting.has(jobId),
    isKnown: (jobId) => waiting.has(jobId),
    get isTaken() {
      return holder !== null;
    },
    whenFree: () =>
      holder === null ? Promise.resolve() : new Promise((resolve) => wakeUps.push(resolve)),
  };
}

export const largePages = createLargePagePlace();
