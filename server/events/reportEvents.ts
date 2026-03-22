import { EventEmitter } from 'events';

const reportEvents = new EventEmitter();
reportEvents.setMaxListeners(100); // reasonable limit

export function emitScreenshotReady(jobId: string, screenshotUrl: string) {
  reportEvents.emit(`screenshot:${jobId}`, screenshotUrl);
}

export function onScreenshotReady(jobId: string, callback: (url: string) => void): () => void {
  reportEvents.on(`screenshot:${jobId}`, callback);
  return () => reportEvents.removeListener(`screenshot:${jobId}`, callback);
}

export default reportEvents;
