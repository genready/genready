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

import { pageSize } from '../utils/pageTree';

/** 1 MB of HTML, or of attributes in the parsed page. */
export const LARGE_PAGE_CHARS = 1_000_000;
/**
 * Elements, texts, comments and attributes of the parsed page. The work of a
 * scan grows more with them than with the text. 99% of the pages have fewer
 * than 4,000 elements, and that is about 20,000 here.
 */
export const LARGE_PAGE_SIZE = 50_000;

/** True when the page is too large to run next to another one of its kind. */
export function isLargePage(html: string): boolean {
  if (html.length > LARGE_PAGE_CHARS) return true;
  const { size, attributeText } = pageSize(html);
  return size > LARGE_PAGE_SIZE || attributeText > LARGE_PAGE_CHARS;
}

/** The scan has to wait until the scan of another large page ends. */
export class LargePageWait extends Error {
  constructor() {
    super('Another very large page is scanned now');
    this.name = 'LargePageWait';
  }
}

/**
 * Most time that a page of a site scan or a scheduled scan waits for the place.
 * Such a scan is not in the line, and the next scheduled scans wait behind it.
 */
export const LARGE_PAGE_WAIT_MS = 10 * 60_000;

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
  /**
   * True when the place is free, false when it is still taken after `ms`. It
   * can be taken again before the caller runs.
   */
  whenFree(ms: number): Promise<boolean>;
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
    whenFree: (ms) =>
      holder === null
        ? Promise.resolve(true)
        : new Promise((resolve) => {
            const timer = setTimeout(() => resolve(false), ms);
            wakeUps.push(() => {
              clearTimeout(timer);
              resolve(true);
            });
          }),
  };
}

export const largePages = createLargePagePlace();
