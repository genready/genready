/**
 * The screenshot half of a report hero card: a heading, then the shot itself
 * (or a shimmer placeholder while the lazy capture is in flight).
 *
 * Shared by the single-URL report and the domain Site Health Report so both
 * heroes present the captured page identically.
 */
export const SCREENSHOT_HEIGHT = 400;

interface ReportScreenshotPanelProps {
  /** Resolved screenshot URL, or null while it is still being captured. */
  screenshotUrl: string | null;
  /** Page the shot belongs to - used for the alt text. */
  url: string;
  heading?: string;
  /** Print rendering drops the shimmer animation. */
  printMode?: boolean;
  /**
   * Shown instead of "Capturing website preview" when the caller knows no
   * capture is coming (e.g. the crawl never scored the homepage).
   */
  emptyHint?: string;
  height?: number;
}

export function ReportScreenshotPanel({
  screenshotUrl,
  url,
  heading = 'Website Screenshot',
  printMode = false,
  emptyHint,
  height = SCREENSHOT_HEIGHT,
}: ReportScreenshotPanelProps) {
  return (
    <div className="flex flex-col" data-testid="report-screenshot-panel">
      <h3 className="mb-6 text-xl font-semibold text-slate-900">{heading}</h3>
      <div
        className="border border-slate-100 rounded-xl overflow-hidden bg-gradient-to-br from-slate-50 to-slate-100"
        style={{ height: `${height}px` }}
      >
        {screenshotUrl ? (
          <div className="h-full flex items-center justify-center p-5">
            <img
              src={screenshotUrl}
              alt={`Screenshot of ${url}`}
              className="max-w-full max-h-full object-contain rounded-xl border border-slate-200 shadow-lg"
              data-testid="img-screenshot"
            />
          </div>
        ) : (
          <div className="h-full flex items-center justify-center p-5">
            <div className="w-full max-w-[600px] h-full max-h-[350px] rounded-xl border border-slate-200 bg-slate-100 overflow-hidden relative">
              {!printMode && (
                <div className="absolute inset-0 bg-gradient-to-r from-transparent via-white/60 to-transparent animate-shimmer" />
              )}
              <div className="absolute inset-0 flex flex-col items-center justify-center text-slate-600">
                <svg
                  className="w-12 h-12 mb-3 opacity-50"
                  fill="none"
                  stroke="currentColor"
                  viewBox="0 0 24 24"
                >
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth={1.5}
                    d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z"
                  />
                </svg>
                <p className="text-sm font-medium">
                  {emptyHint ? 'No screenshot' : 'Loading screenshot...'}
                </p>
                <p className="text-xs text-slate-600 mt-1">
                  {emptyHint ?? 'Capturing website preview'}
                </p>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
