import { useQuery } from '@tanstack/react-query';
import { Link } from 'wouter';
import { Button } from '@/components/ui/button';
import { FixFileRowView } from '@/components/fix-file-row';
import { useAuth } from '@/hooks/use-auth';
import { sitePath, SITES_PATH } from '@/lib/app-paths';
import { getReportFixFiles, viewerFor, type FixFilesViewer } from '@/lib/api-fix-files';
import type { FixFilesLlms, FixFilesResponse } from '@shared/fixFiles';
import { CloudOnly } from '@/components/cloud-only';

function LlmsRow({ llms, viewer }: { llms: FixFilesLlms; viewer: FixFilesViewer }) {
  return (
    <div data-testid="fix-file-llms_txt" className="border-t border-slate-100 py-5">
      <code className="font-mono text-sm font-semibold text-slate-900">llms.txt</code>
      {viewer === 'pro' ? (
        <p className="mt-2 text-sm text-slate-600">
          Built from your site analysis.{' '}
          <Link
            href={llms.domainId ? sitePath(llms.domainId) : SITES_PATH}
            className="font-medium text-blue-700 underline hover:no-underline"
          >
            {llms.domainId ? 'Open your site report' : 'Add this site'}
          </Link>
        </p>
      ) : (
        <CloudOnly>
          <p className="mt-2 text-sm text-slate-600">
            llms.txt lists your most important pages, so it&apos;s built from a site analysis, which
            comes with Pro.
          </p>
        </CloudOnly>
      )}
    </div>
  );
}

function CallToAction({
  viewer,
  variant,
}: {
  viewer: FixFilesViewer;
  variant?: 'default' | 'outline';
}) {
  if (viewer === 'pro') return null;
  const returnTo =
    typeof window !== 'undefined'
      ? encodeURIComponent(window.location.pathname + window.location.search)
      : '';
  const href = viewer === 'anonymous' ? `/auth/register?returnTo=${returnTo}` : '/pricing';
  return (
    <CloudOnly>
      <div className="mt-6 flex justify-center">
        <Button asChild variant={variant}>
          <Link href={href} data-testid="button-fix-files-cta">
            {viewer === 'anonymous' ? 'Sign up to unlock' : 'Upgrade to download'}
          </Link>
        </Button>
      </div>
    </CloudOnly>
  );
}

export function FixFilesSection({
  data,
  isLoading,
  isError,
  isAuthenticated,
  buttonVariant,
}: {
  data?: FixFilesResponse;
  isLoading: boolean;
  isError: boolean;
  isAuthenticated: boolean;
  /** 'outline' beside another main button: a view has only one. */
  buttonVariant?: 'default' | 'outline';
}) {
  const viewer = data ? viewerFor(data, isAuthenticated) : null;
  return (
    <section
      aria-labelledby="fix-files-heading"
      data-testid="fix-files-section"
      className="rounded-xl bg-white p-8 shadow-lg shadow-slate-200/50 md:p-10"
    >
      <h2 id="fix-files-heading" className="text-xl font-semibold text-slate-900">
        Your fix files
      </h2>
      <p className="mt-1 max-w-2xl text-sm text-slate-500">
        Ready-to-commit files built from your scan. We don&apos;t guess: anything we didn&apos;t
        measure is marked for you to fill in.
      </p>

      <div className="mt-6">
        {isLoading && (
          <div className="space-y-4" role="status" aria-busy>
            <span className="sr-only">Building your fix files</span>
            <div className="h-16 animate-pulse rounded-lg bg-slate-100" />
            <div className="h-16 animate-pulse rounded-lg bg-slate-100" />
          </div>
        )}
        {!isLoading && (isError || !data) && (
          <p className="text-sm text-slate-500">
            We couldn&apos;t build your fix files. Refresh to try again.
          </p>
        )}
        {!isLoading && !isError && data && viewer && (
          <>
            {data.files.map((row) => (
              <FixFileRowView key={row.kind} row={row} viewer={viewer} />
            ))}
            <LlmsRow llms={data.llms} viewer={viewer} />
            <CallToAction viewer={viewer} variant={buttonVariant} />
          </>
        )}
      </div>
    </section>
  );
}

/** Report-page container. Rendered only once the report is complete. */
export function ReportFixFiles({
  jobId,
  isAuthenticated,
  buttonVariant,
}: {
  jobId: string;
  isAuthenticated: boolean;
  buttonVariant?: 'default' | 'outline';
}) {
  const { user, isLoading: authLoading } = useAuth();
  // Keyed by viewer: after signing in, the locked copy must not be reused.
  // Waits for sign-in status so a page load asks once, under the right key.
  const { data, isLoading, isError } = useQuery({
    queryKey: ['/api/report', jobId, 'fix-files', user?.id ?? 'anon'],
    queryFn: () => getReportFixFiles(jobId),
    enabled: Boolean(jobId) && !authLoading,
    refetchOnWindowFocus: false,
  });
  return (
    <FixFilesSection
      data={data}
      isLoading={isLoading}
      isError={isError}
      isAuthenticated={isAuthenticated}
      buttonVariant={buttonVariant}
    />
  );
}
