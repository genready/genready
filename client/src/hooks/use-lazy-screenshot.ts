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
  const [resolvedUrl, setResolvedUrl] = useState<string | null>(null);

  // Reset when the report changes, so a previous report's shot never leaks
  // into the next one.
  useEffect(() => {
    setResolvedUrl(null);
  }, [reportId]);

  const missing = !existingUrl && !resolvedUrl;
  const shouldResolve = !!reportId && enabled && missing;

  useEffect(() => {
    if (!shouldResolve) return;
    let cancelled = false;

    // The capture endpoint returns the stored URL when one exists. Otherwise
    // it joins the capture already running for this report, or starts one.
    // After a failed capture it answers null for a day without a new paid
    // call (server/workers/screenshotGate.ts). So asking again is cheap.
    //
    // One request is not enough. A capture can outlive the request that
    // started it (headless Chromium against a slow or bot-challenging site),
    // and it can be started by another tab or by the worker. In all of those
    // the shot lands in the database while this page holds a null response,
    // and the old single-shot version then sat on the placeholder until the
    // user reloaded - which is exactly what they had to do.
    const poll = async () => {
      for (let attempt = 0; attempt < 6 && !cancelled; attempt++) {
        try {
          const res = await apiRequest(`/api/report/${reportId}/screenshot`, 'POST', {});
          const data = (await res.json()) as { screenshotUrl: string | null };
          if (cancelled) return;
          if (data.screenshotUrl) {
            setResolvedUrl(data.screenshotUrl);
            return;
          }
        } catch {
          // Network hiccup or a capture already running server-side. Fall
          // through to the wait and ask again.
        }
        await new Promise((r) => setTimeout(r, 5000));
      }
    };
    void poll();

    // The event stream delivers a capture finished elsewhere without waiting
    // for the next poll tick.
    const eventSource = new EventSource(`/api/report/${reportId}/events`);
    eventSource.onmessage = (event) => {
      try {
        const data = JSON.parse(event.data);
        if (data.type === 'screenshot' && data.screenshotUrl) {
          if (!cancelled) setResolvedUrl(data.screenshotUrl);
          eventSource.close();
        }
      } catch {}
    };
    eventSource.onerror = () => {
      eventSource.close();
    };

    return () => {
      cancelled = true;
      eventSource.close();
    };
  }, [shouldResolve, reportId]);

  return existingUrl || resolvedUrl || null;
}
