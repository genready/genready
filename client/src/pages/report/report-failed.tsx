import { CircleAlert } from 'lucide-react';
import { Link } from 'wouter';
import { PageWidth } from '@/components/app-page';
import { Button } from '@/components/ui/button';
import { useDashboardContext } from '@/contexts/dashboard-context';
import type { ReportStatus } from '@/lib/api';
import { SCANS_PATH } from '@/lib/app-paths';
import { toDisplayUrl } from '@/lib/url-display';
import type { ReportActions } from './use-report-actions';

const CANCELLED = 'The scan stopped before the end, so it has no result.';
const NO_REASON = 'The scan stopped before the end. Please try again.';
/** For every reason, also when we were the problem. */
const FOR_OTHER_PEOPLE = 'The scan did not finish. Check the address, then try again.';

/**
 * The stored text of a failed scan: a sentence, and for most errors a list
 * "What you can try" (formatErrorMessage in server/workers/analysis/errorDetection.ts).
 * A text with that list was written for users. A text without it can be the
 * message of an exception, with an address inside the network, so only the
 * account of the report sees it.
 */
function reasonFor(errorMessage: string | null | undefined, isOwner: boolean) {
  const [sentence, details = ''] = (errorMessage ?? '').split('\n\n');
  const tips = details.split('\n').filter((line) => line.startsWith('• '));
  if (tips.length === 0 && !isOwner) return { sentence: FOR_OTHER_PEOPLE, tips };
  return { sentence: sentence || NO_REASON, tips: tips.map((line) => line.slice(2)) };
}

interface ReportFailedProps {
  status: ReportStatus;
  readOnly: boolean;
  scan: ReportActions['scan'];
}

/** The page of a scan that ended without a result: it failed, or someone cancelled it. */
export function ReportFailed({ status, readOnly, scan }: ReportFailedProps) {
  const { insideDashboard } = useDashboardContext();
  const cancelled = status.status === 'cancelled';
  const { sentence, tips } = cancelled
    ? { sentence: CANCELLED, tips: [] }
    : reasonFor(status.errorMessage, status.isOwner === true);
  return (
    <PageWidth>
      <div className="mx-auto max-w-2xl rounded-xl border border-red-200 bg-red-50 p-6 sm:p-8">
        <CircleAlert className="mx-auto mb-4 h-12 w-12 text-red-600" aria-hidden />
        <h1 className="mb-2 text-center text-xl font-semibold text-red-900">
          {cancelled ? 'This page scan was cancelled' : 'This page scan failed'}
        </h1>
        <div className="mb-6 space-y-4 text-red-800" data-testid="text-error-message">
          <p className="text-center font-medium">{sentence}</p>
          {tips.length > 0 && (
            <div className="rounded-lg bg-white p-4">
              <p className="mb-2 font-semibold">What you can try</p>
              <ul className="list-disc space-y-2 pl-5 text-sm marker:text-red-400">
                {tips.map((tip) => (
                  <li key={tip}>{tip}</li>
                ))}
              </ul>
            </div>
          )}
        </div>
        <div className="mb-6 rounded-lg bg-white p-4">
          <p className="mb-1 text-sm text-slate-600">Address of the page</p>
          <p className="break-all font-mono text-sm text-slate-900">{toDisplayUrl(status.url)}</p>
        </div>
        {!readOnly && (
          <div className="flex flex-col justify-center gap-3 sm:flex-row">
            <Button asChild variant="outline" data-testid="button-try-different">
              <Link href={insideDashboard ? SCANS_PATH : '/'}>Scan another page</Link>
            </Button>
            <Button
              onClick={() => void scan.handleAnalyze(status.url)}
              disabled={scan.isAnalyzing}
              data-testid="button-retry"
            >
              {scan.isAnalyzing ? 'Starting the scan...' : 'Scan this page again'}
            </Button>
          </div>
        )}
        {scan.analyzeError && (
          <p role="alert" className="mt-3 text-center text-sm text-red-700">
            {scan.analyzeError}
          </p>
        )}
      </div>
    </PageWidth>
  );
}
