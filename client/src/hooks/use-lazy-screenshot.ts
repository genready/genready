/**
 * Resolves a report's screenshot, capturing it on demand when missing.
 *
 * Site-analysis bulk runs skip screenshots so a 2000-page crawl doesn't burn
 * N capture credits, which leaves completed reports with a null
 * `screenshotUrl`. This hook covers that gap for any surface that wants to
 * show the shot: it POSTs the lazy-capture endpoint once, then listens on the
 * report event stream so a capture triggered elsewhere (another tab, the
 * worker finishing late) still lands without a refresh.
 *
 * Shared by the single-URL report hero and the domain Site Health Report hero,
 * which resolves the screenshot of its homepage page row.
 */
import { useEffect, useState } from 'react';
import { apiRequest } from '@/lib/queryClient';

export interface UseLazyScreenshotOptions {
  /** Analysis report id (job id). Null disables the hook. */
  reportId: string | null | undefined;
  /** Screenshot already known from the report/status payload, if any. */
  existingUrl: string | null | undefined;
  /** Only capture once the report is actually complete. */
  enabled: boolean;
}

export function useLazyScreenshot({
  reportId,
  existingUrl,
  enabled,
}: UseLazyScreenshotOptions): string | null {
  const [sseScreenshotUrl, setSseScreenshotUrl] = useState<string | null>(null);
  const [lazyCaptureRequested, setLazyCaptureRequested] = useState(false);

  // Reset when the report changes, so a previous report's shot never leaks
  // into the next one.
  useEffect(() => {
    setSseScreenshotUrl(null);
    setLazyCaptureRequested(false);
  }, [reportId]);

  const missing = !existingUrl && !sseScreenshotUrl;
  const shouldResolve = !!reportId && enabled && missing;

  useEffect(() => {
    if (!shouldResolve || lazyCaptureRequested) return;
    setLazyCaptureRequested(true);
    (async () => {
      try {
        const res = await apiRequest(`/api/report/${reportId}/screenshot`, 'POST', {});
        const data = (await res.json()) as { screenshotUrl: string | null };
        if (data.screenshotUrl) setSseScreenshotUrl(data.screenshotUrl);
      } catch {
        // Non-critical - the SSE listener below can still deliver the URL, and
        // a later visit re-triggers if it's still missing.
      }
    })();
  }, [shouldResolve, lazyCaptureRequested, reportId]);

  useEffect(() => {
    if (!shouldResolve) return;

    const eventSource = new EventSource(`/api/report/${reportId}/events`);

    eventSource.onmessage = (event) => {
      try {
        const data = JSON.parse(event.data);
        if (data.type === 'screenshot' && data.screenshotUrl) {
          setSseScreenshotUrl(data.screenshotUrl);
          eventSource.close();
        }
      } catch {}
    };

    eventSource.onerror = () => {
      eventSource.close();
    };

    return () => {
      eventSource.close();
    };
  }, [shouldResolve, reportId]);

  return existingUrl || sseScreenshotUrl || null;
}
