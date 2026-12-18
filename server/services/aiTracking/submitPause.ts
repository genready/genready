/**
 * The pause of the submits to the vendor (no credits, or a rejected key). It is
 * memory of this process only: a restart or the next UTC day ends it. The job
 * sets it, and the overview reads it so it shows no time left during a pause.
 */
import { todayUtc } from './schedule';

/** The UTC day on which no more batches are sent, or null. */
let pausedOn: string | null = null;

export function pauseSubmits(now: Date): void {
  pausedOn = todayUtc(now);
}

export function submitsPaused(now: Date): boolean {
  return pausedOn === todayUtc(now);
}

/** For tests. */
export function resetSubmitPause(): void {
  pausedOn = null;
}
