import { Link, useLocation } from 'wouter';
import { CheckCircle2, XCircle, Loader2, Clock, AlertTriangle, Play } from 'lucide-react';
import type { RescanPageView, RescanView } from '@shared/rescan';
import { NO_PAGE_SCANNED_MESSAGE } from '@shared/scanResult';
import { appReportPath, sitePath, siteScanPath } from '@/lib/app-paths';
import { useRescan, useResumeSiteAnalysis, useStartTargetedAnalysis } from '../hooks/use-domains';
import { useToast } from '../hooks/use-toast';
import { describeSiteRunError } from '../lib/site-run-errors';

interface Props {
  siteAnalysisId: string;
  /** On the site page itself the panel steps aside once the re-scan is done. */
  hideWhenComplete?: boolean;
}

function pathOf(url: string): string {
  try {
    const u = new URL(url);
    return u.pathname + u.search || '/';
  } catch {
    return url;
  }
}

function scoreText(page: RescanPageView): string {
  const before = page.before?.score;
  const after = page.after?.score;
  if (before == null && after == null) return '';
  if (after == null) return `${before}`;
  if (before == null) return `${after}`;
  return `${before} → ${after}`;
}

function Verdict({ page }: { page: RescanPageView }) {
  switch (page.verdict) {
    case 'fixed':
      return (
        <span className="inline-flex items-center gap-1.5 font-medium text-emerald-700">
          <CheckCircle2 className="h-4 w-4" aria-hidden="true" /> Fixed
        </span>
      );
    case 'still_failing':
      return (
        <span className="inline-flex items-center gap-1.5 font-medium text-red-700">
          <XCircle className="h-4 w-4" aria-hidden="true" /> Still failing
        </span>
      );
    case 'checked':
      return (
        <span className="inline-flex items-center gap-1.5 text-slate-700">
          <CheckCircle2 className="h-4 w-4" aria-hidden="true" /> Checked
        </span>
      );
    case 'checking':
      return (
        <span className="inline-flex items-center gap-1.5 text-blue-700">
          <Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" aria-hidden="true" />{' '}
          Checking…
        </span>
      );
    case 'error':
      return (
        <span className="inline-flex items-center gap-1.5 text-amber-700">
          <AlertTriangle className="h-4 w-4" aria-hidden="true" /> Could not check
        </span>
      );
    default:
      return (
        <span className="inline-flex items-center gap-1.5 text-slate-500">
          <Clock className="h-4 w-4" aria-hidden="true" /> Waiting
        </span>
      );
  }
}

function formatScore(n: number | null): string {
  return n == null ? '-' : n.toFixed(1);
}

/**
 * "95.2 → 95.6 (+0.4)". Small moves round to the same one-decimal number on
 * both sides, so the change is spelled out: a line reading "95.2 → 95.2"
 * after a page score moved looked like the re-scan did nothing.
 */
export function siteScoreChange(before: number | null, after: number | null): string {
  if (before == null || after == null) return `${formatScore(before)} → ${formatScore(after)}`;
  const diff = after - before;
  const change =
    Math.abs(diff) < 0.05
      ? diff === 0
        ? 'no change'
        : `${diff > 0 ? '+' : '−'}<0.1`
      : `${diff > 0 ? '+' : '−'}${Math.abs(diff).toFixed(1)}`;
  return `${formatScore(before)} → ${formatScore(after)} (${change})`;
}

/** Counts for the summary line and the progress bar. */
export function summarizeRescan(view: Pick<RescanView, 'pages'>) {
  const done = view.pages.filter((p) => !['waiting', 'checking'].includes(p.verdict)).length;
  return {
    total: view.pages.length,
    done,
    fixed: view.pages.filter((p) => p.verdict === 'fixed').length,
    failing: view.pages.filter((p) => p.verdict === 'still_failing'),
  };
}

/**
 * The page after "Re-scan N pages" on an issue card: which issue, which pages,
 * and for each one whether the fix worked. The pages the re-scan did not touch
 * are not listed; they keep their last results in the site report.
 */
export function RescanPanel({ siteAnalysisId, hideWhenComplete }: Props) {
  const { data: view, isLoading, isError } = useRescan(siteAnalysisId);
  const { mutate: resume, isPending: resuming } = useResumeSiteAnalysis(siteAnalysisId);
  const { mutate: rescan, isPending: rescanning } = useStartTargetedAnalysis(view?.domainId ?? '');
  const { toast } = useToast();
  const [, navigate] = useLocation();

  if (isLoading) return <div className="py-8 text-sm text-slate-500">Loading re-scan…</div>;
  if (isError || !view) {
    return <div className="py-8 text-sm text-red-700">Could not load this re-scan.</div>;
  }
  if (view.status === 'complete' && hideWhenComplete) return null;

  const { total, done, fixed, failing } = summarizeRescan(view);
  const finished = view.status === 'complete';
  const issueNamed = !!view.issue;
  const started = new Date(view.createdAt).toLocaleTimeString(undefined, {
    hour: '2-digit',
    minute: '2-digit',
  });
  const reportHref = sitePath(view.domainId);

  function rescanFailing() {
    rescan(
      { urls: failing.map((p) => p.url), issue: view!.issue ?? undefined },
      {
        onSuccess: (res) => navigate(siteScanPath(view!.domainId, res.siteAnalysisId)),
        onError: (err) =>
          toast({ title: 'Re-scan not started', description: describeSiteRunError(err) }),
      },
    );
  }

  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-xl font-semibold text-slate-900">
          {issueNamed ? `Re-scan: ${view.issue!.title}` : `Re-scan of ${total} pages`}
        </h2>
        <p className="mt-1 text-sm text-slate-600">
          {issueNamed
            ? `Checking the ${total} ${total === 1 ? 'page' : 'pages'} you fixed`
            : `Checking ${total} ${total === 1 ? 'page' : 'pages'} again`}{' '}
          · started {started}
        </p>
      </div>

      <div className="rounded-xl bg-white p-5 shadow-lg shadow-slate-200/50 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-3" aria-live="polite">
          <p className="text-sm font-medium text-slate-800">
            {issueNamed && done > 0 ? (
              <>
                <span className="text-emerald-700">✓ {fixed} fixed</span>
                <span className="mx-2 text-slate-300">|</span>
                <span className={failing.length > 0 ? 'text-red-700' : 'text-slate-600'}>
                  ✗ {failing.length} still failing
                </span>
              </>
            ) : finished ? (
              'Done'
            ) : (
              'Checking your pages…'
            )}
          </p>
          <p className="text-sm text-slate-600">
            {done} of {total} checked
          </p>
        </div>
        <div
          className="mt-3 h-2 w-full overflow-hidden rounded-full bg-slate-100"
          role="progressbar"
          aria-label="Pages checked"
          aria-valuemin={0}
          aria-valuemax={total}
          aria-valuenow={done}
        >
          <div
            className="h-full bg-blue-600 transition-[width] duration-300 ease-out motion-reduce:transition-none"
            style={{ width: `${total ? Math.round((done / total) * 100) : 0}%` }}
          />
        </div>

        {view.status === 'paused' && (
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3">
            <span className="text-sm text-amber-900">This re-scan was paused.</span>
            <button
              type="button"
              onClick={() => resume()}
              disabled={resuming}
              className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-50"
            >
              <Play className="h-4 w-4" aria-hidden="true" />
              {resuming ? 'Resuming…' : 'Resume'}
            </button>
          </div>
        )}

        <div className="mt-5 overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-slate-200 text-left">
                <th className="py-2 pr-4 font-medium text-slate-600">Page</th>
                <th className="py-2 pr-4 font-medium text-slate-600">Result</th>
                <th className="py-2 text-right font-medium text-slate-600">Score</th>
              </tr>
            </thead>
            <tbody>
              {view.pages.map((page) => (
                <tr key={page.url} className="border-b border-slate-100 align-top last:border-0">
                  <td className="py-3 pr-4">
                    {page.after?.reportId ? (
                      <Link
                        href={appReportPath(page.after.reportId)}
                        className="break-all text-blue-700 hover:underline"
                      >
                        {pathOf(page.url)}
                      </Link>
                    ) : (
                      <span className="break-all text-slate-800">{pathOf(page.url)}</span>
                    )}
                    {page.verdict === 'still_failing' && page.after?.problem && (
                      <p className="mt-1 text-xs text-slate-600">{page.after.problem}</p>
                    )}
                  </td>
                  <td className="whitespace-nowrap py-3 pr-4">
                    <Verdict page={page} />
                  </td>
                  <td className="whitespace-nowrap py-3 text-right tabular-nums text-slate-800">
                    {scoreText(page)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {view.status === 'failed' && total > 0 && view.pages.every((p) => p.verdict === 'error') && (
        <p className="text-sm text-slate-700">{NO_PAGE_SCANNED_MESSAGE}</p>
      )}

      {finished && (
        <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-slate-200 bg-white px-5 py-4">
          <p className="text-sm text-slate-700">
            <span className="font-medium text-slate-900">
              Site score {siteScoreChange(view.siteScore.before, view.siteScore.after)}
            </span>
            {view.otherPages > 0 && (
              <span className="text-slate-600">
                {' '}
                · the other {view.otherPages} pages keep their last results
              </span>
            )}
          </p>
          <div className="flex flex-wrap gap-2">
            {issueNamed && failing.length > 0 && (
              <button
                type="button"
                onClick={rescanFailing}
                disabled={rescanning}
                className="rounded-lg border border-slate-300 px-3 py-2 text-sm font-medium text-slate-800 hover:border-slate-400 disabled:opacity-50"
              >
                {rescanning
                  ? 'Starting…'
                  : `Re-scan the ${failing.length} failing ${failing.length === 1 ? 'page' : 'pages'}`}
              </button>
            )}
            <Link
              href={reportHref}
              className="rounded-lg bg-blue-600 px-3 py-2 text-sm font-medium text-white hover:bg-blue-700"
            >
              Back to site report
            </Link>
          </div>
        </div>
      )}
    </div>
  );
}
