import logoImage from '@assets/genready-ai-logo-150px_1764620632963.png';
import { SCREENSHOT_HEIGHT } from '@/components/report-screenshot-panel';

/**
 * Header-shaped placeholder: same height and logo position as <Header />, no
 * navigation. The server cannot know whether the visitor is signed in, so it
 * shows neither the account menu nor the sign-in buttons.
 */
export function ReportSkeletonHeader() {
  return (
    <header>
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="flex items-center justify-between h-16 relative">
          <a href="/" className="md:hidden absolute left-1/2 -translate-x-1/2 flex items-center">
            <img src={logoImage} alt="Gen Ready AI" className="h-10 w-10 object-contain" />
          </a>
          <a href="/" className="hidden md:flex items-center space-x-3">
            <img src={logoImage} alt="Gen Ready AI" className="h-10 w-10 object-contain" />
            <span className="text-xl font-bold text-slate-900">Gen Ready</span>
          </a>
        </div>
      </div>
    </header>
  );
}

/**
 * The top of a report (URL bar, score card, screenshot) as grey blocks.
 *
 * Shown twice with identical markup: as static HTML inside the report page's
 * shell (server/static.ts), so the browser paints it before any JavaScript
 * has loaded, and by pages/report.tsx while the report data is on its way.
 * No hooks and no browser globals, so it renders the same in both places.
 */
export function ReportSkeletonBody() {
  return (
    <main
      className="flex-1 max-w-7xl mx-auto px-3 sm:px-6 lg:px-8 py-4 sm:py-8 w-full"
      aria-busy="true"
    >
      <div className="bg-white rounded-2xl border border-slate-100 shadow-sm shadow-slate-100/50 p-6 md:p-8 mb-10">
        <p role="status" className="text-sm font-medium text-slate-500 mb-5">
          Loading report...
        </p>
        <div className="h-11 sm:h-16 rounded-full border-2 border-slate-200 bg-slate-50 animate-pulse" />
      </div>

      <div className="bg-white rounded-2xl shadow-lg shadow-slate-200/50 p-8 md:p-10 mb-10">
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-10 animate-pulse">
          <div className="flex flex-col">
            <div className="h-7 w-64 max-w-full rounded-md bg-slate-200 mb-6" />
            <div className="mx-auto h-44 w-44 rounded-full border-[14px] border-slate-100" />
            <div className="mt-8 pt-8 border-t border-slate-100 space-y-4">
              <div className="h-12 rounded-xl bg-slate-100" />
              <div className="h-12 rounded-xl bg-slate-100" />
            </div>
          </div>
          <div className="rounded-xl bg-slate-100" style={{ height: SCREENSHOT_HEIGHT }} />
        </div>
      </div>
    </main>
  );
}

/** The whole placeholder page, as the report shell sends it. */
export function ReportSkeleton() {
  return (
    <div className="min-h-screen bg-slate-50 flex flex-col">
      <ReportSkeletonHeader />
      <ReportSkeletonBody />
    </div>
  );
}
