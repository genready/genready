/**
 * The pause of Listen after Bright Data rejects the key or has no credits. It is memory of this
 * process only: a restart or one hour ends it. Same idea as aiTracking/submitPause.ts.
 */
const PAUSE_MS = 60 * 60_000;

let pausedUntil = 0;

export function pauseListen(now: Date): void {
  pausedUntil = now.getTime() + PAUSE_MS;
}

export function listenPaused(now: Date): boolean {
  return now.getTime() < pausedUntil;
}

/** For tests. */
export function resetListenPause(): void {
  pausedUntil = 0;
}
