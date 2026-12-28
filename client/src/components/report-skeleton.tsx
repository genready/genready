import logoImage from '@assets/genready-ai-logo-150px_1764620632963.png';
import { PageWidth } from '@/components/app-page';
import { SCREENSHOT_HEIGHT } from '@/components/report-screenshot-panel';
import { selfHost } from '@/lib/self-host';

/**
 * Header-shaped placeholder: same height and logo position as <Header />, no
 * navigation. The server cannot know whether the visitor is signed in, so it
 * shows neither the account menu nor the sign-in buttons.
 */
export function ReportSkeletonHeader() {
  return (
    <header>
      <div className="mx-auto max-w-page px-4 sm:px-6 lg:px-8">
        <div className="flex h-16 items-center">
          <a href="/" data-button="" className="flex items-center gap-3">
            <img
              src={logoImage}
              alt=""
              width={40}
              height={40}
              className="h-10 w-10 object-contain"
            />
            <span className="text-xl font-bold text-slate-900">GenReady</span>
          </a>
        </div>
      </div>
    </header>
  );
}

/** The tabs of the page, or on a phone the row of the first section, are 45 px and 56 px high. */
function TabsPlaceholder() {
  return (
    <div className="flex h-14 items-center gap-6 border-t border-slate-200 md:mb-6 md:h-[45px] md:border-b md:border-t-0">
      <div className="h-4 w-28 rounded bg-slate-200 md:w-16" />
      <div className="hidden h-4 w-12 rounded bg-slate-100 md:block" />
      <div className="hidden h-4 w-16 rounded bg-slate-100 md:block" />
      <div className="hidden h-4 w-24 rounded bg-slate-100 md:block" />
    </div>
  );
}

/**
 * The top of a report (head, tabs, score card, screenshot) as grey blocks.
 *
 * Shown twice with identical markup: as static HTML inside the report page's
 * shell (server/static.ts), so the browser paints it before any JavaScript
 * has loaded, and by pages/report while the report data is on its way.
 * No hooks and no browser globals, so it renders the same in both places.
 *
 * `inApp`: the layout of the app has the breadcrumb where the public page has
 * the recent scans. A visitor of a self-hosted copy has neither.
 */
export function ReportSkeletonBody({ inApp = false }: { inApp?: boolean }) {
  return (
    <PageWidth>
      <div aria-busy="true" className="animate-pulse">
        {!inApp && !selfHost() && (
          <div className="-mt-2 mb-2 flex h-11 items-center md:h-9">
            <div className="h-4 w-32 rounded bg-slate-100" />
          </div>
        )}
        <div className="mb-6 flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
          <div>
            <p role="status" className="text-2xl font-bold tracking-tight text-slate-600">
              Loading report...
            </p>
            <div className="mt-1 flex h-5 items-center">
              <div className="h-3 w-56 rounded bg-slate-200" />
            </div>
          </div>
          <div className="flex gap-2">
            <div className="h-11 w-24 rounded-lg bg-slate-100 md:h-10" />
            <div className="h-11 w-20 rounded-lg bg-slate-100 md:h-10" />
          </div>
        </div>
        <TabsPlaceholder />
        <div className="grid grid-cols-1 gap-10 rounded-xl bg-white p-6 shadow-lg shadow-slate-200/50 md:p-10 lg:grid-cols-2">
          <div className="flex flex-col">
            <div className="mb-6 h-7 w-64 max-w-full rounded-md bg-slate-200" />
            <div className="mx-auto h-44 w-44 rounded-full border-[14px] border-slate-100" />
            <div className="mt-8 space-y-4 border-t border-slate-100 pt-8">
              <div className="h-12 rounded-xl bg-slate-100" />
              <div className="h-12 rounded-xl bg-slate-100" />
            </div>
          </div>
          <div className="rounded-xl bg-slate-100" style={{ height: SCREENSHOT_HEIGHT }} />
        </div>
      </div>
    </PageWidth>
  );
}

/** The whole placeholder page, as the report shell sends it. */
export function ReportSkeleton() {
  return (
    <div className="flex min-h-screen flex-col bg-slate-50">
      <ReportSkeletonHeader />
      <main className="flex-1">
        <ReportSkeletonBody />
      </main>
    </div>
  );
}
