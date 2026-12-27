/**
 * Tells the steps of a scan that it must end soon: someone cancelled it, or the
 * server stops. The server waits only 30 seconds for its scans, so a step that
 * waits for a next try gives up on this signal.
 */
import { AsyncLocalStorage } from 'async_hooks';

const current = new AsyncLocalStorage<AbortSignal>();
const running = new Map<string, AbortController>();
let isServerStopping = false;

/** Runs one scan. Its steps get the signal from `scanStopSignal`. */
export async function withScanStop<T>(jobId: string, scan: () => Promise<T>): Promise<T> {
  const controller = new AbortController();
  if (isServerStopping) controller.abort();
  running.set(jobId, controller);
  try {
    return await current.run(controller.signal, scan);
  } finally {
    running.delete(jobId);
  }
}

/** Undefined outside a scan. */
export function scanStopSignal(): AbortSignal | undefined {
  return current.getStore();
}

export function stopScanWaits(jobId: string): void {
  running.get(jobId)?.abort();
}

/** For a server that stops: also a scan that starts after this does not wait. */
export function stopAllScanWaits(): void {
  isServerStopping = true;
  for (const controller of running.values()) controller.abort();
}
