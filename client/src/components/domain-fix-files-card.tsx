import { useQuery } from '@tanstack/react-query';
import { FixFileRowView } from '@/components/fix-file-row';
import { useAuth } from '@/hooks/use-auth';
import { getDomainFixFiles } from '@/lib/api-fix-files';
import type { FixFilesResponse } from '@shared/fixFiles';

export function DomainFixFilesView({
  data,
  isLoading,
  isError,
}: {
  data?: FixFilesResponse;
  isLoading: boolean;
  isError: boolean;
}) {
  // Domain owners are signed in, so a locked response means a free plan.
  const viewer = data && !data.locked ? 'pro' : 'free';
  return (
    <section
      aria-labelledby="domain-fix-files-heading"
      data-testid="domain-fix-files"
      className="rounded-2xl bg-white p-6 shadow-sm"
    >
      <h2 id="domain-fix-files-heading" className="mb-3 text-lg font-semibold">
        Fix files
      </h2>
      {isLoading && (
        <div className="h-16 animate-pulse rounded-lg bg-slate-100" role="status" aria-busy>
          <span className="sr-only">Building your fix files</span>
        </div>
      )}
      {!isLoading && (isError || !data) && (
        <p className="text-sm text-slate-500">
          We couldn&apos;t build your fix files. Refresh to try again.
        </p>
      )}
      {!isLoading && !isError && data && (
        <>
          {data.files.map((row) => (
            <FixFileRowView key={row.kind} row={row} viewer={viewer} />
          ))}
          {data.llms.reason === 'no_run' && (
            <p className="border-t border-slate-100 pt-5 text-sm text-slate-600">
              Run a site analysis to build your llms.txt.
            </p>
          )}
        </>
      )}
    </section>
  );
}

export function DomainFixFilesCard({ domainId }: { domainId: string }) {
  const { user, isLoading: authLoading } = useAuth();
  // Keyed by viewer, so a plan change after signing in is not hidden by the cache.
  // Waits for sign-in status so a page load asks once, under the right key.
  const { data, isLoading, isError } = useQuery({
    queryKey: ['/api/domains', domainId, 'fix-files', user?.id ?? 'anon'],
    queryFn: () => getDomainFixFiles(domainId),
    enabled: !authLoading,
    refetchOnWindowFocus: false,
  });
  return <DomainFixFilesView data={data} isLoading={isLoading} isError={isError} />;
}
