import { EventEmitter } from 'events';

export interface SiteAnalysisUpdate {
  siteAnalysisId: string;
  type: 'page_completed' | 'page_failed' | 'completed' | 'failed' | 'paused' | 'resumed';
  payload?: Record<string, unknown>;
}

class SiteAnalysisEventBus extends EventEmitter {}

export const siteAnalysisEvents = new SiteAnalysisEventBus();
siteAnalysisEvents.setMaxListeners(1000);

export function emitUpdate(update: SiteAnalysisUpdate): void {
  siteAnalysisEvents.emit(`sa:${update.siteAnalysisId}`, update);
}

export function subscribe(
  siteAnalysisId: string,
  handler: (update: SiteAnalysisUpdate) => void,
): () => void {
  const key = `sa:${siteAnalysisId}`;
  siteAnalysisEvents.on(key, handler);
  return () => siteAnalysisEvents.off(key, handler);
}
