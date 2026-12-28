/**
 * "Not monitored yet": Search Console properties that no site of the user
 * uses. "Add as a site" adds the property's host as a site; the normal site
 * limits of the plan apply (the server enforces them and the error says why).
 * After a site is added the server links the properties in the background,
 * so the list is reloaded.
 */
import { useQueryClient } from '@tanstack/react-query';
import { Loader2, Plus } from 'lucide-react';
import { useAuth } from '@/hooks/use-auth';
import { useToast } from '@/hooks/use-toast';
import { useCreateDomain } from '@/hooks/use-domains';
import { searchConsoleKeys } from '@/hooks/use-search-console';
import { describeAddDomainError } from '@/lib/add-domain-errors';
import { propertyHost } from '@/lib/search-console';
import type { ConnectionView } from '@shared/searchConsoleTypes';

interface Unlinked {
  siteUrl: string;
  host: string | null;
}

/** Properties with no site, once each (two Google accounts can list the same one). */
export function unlinkedProperties(connections: ConnectionView[]): Unlinked[] {
  const seen = new Map<string, Unlinked>();
  for (const c of connections) {
    for (const p of c.properties) {
      if (p.domainIds.length > 0 || seen.has(p.siteUrl)) continue;
      seen.set(p.siteUrl, { siteUrl: p.siteUrl, host: propertyHost(p.siteUrl) });
    }
  }
  return [...seen.values()];
}

export function UnlinkedProperties({ connections }: { connections: ConnectionView[] }) {
  const { user } = useAuth();
  const { toast } = useToast();
  const qc = useQueryClient();
  const create = useCreateDomain();
  const list = unlinkedProperties(connections);
  if (list.length === 0) return null;

  function add(host: string) {
    create.mutate(
      { hostname: host },
      {
        onSuccess: () => {
          toast({ title: `Added ${host}.` });
          qc.invalidateQueries({ queryKey: searchConsoleKeys.connections });
        },
        onError: (err) =>
          toast({
            title: `Could not add ${host}.`,
            description: describeAddDomainError(err.message, user?.plan, {
              trialEndsAt: user?.trialEndsAt,
            }).text,
            variant: 'destructive',
          }),
      },
    );
  }

  return (
    <div className="mt-6" data-testid="gsc-unlinked">
      <h3 className="text-sm font-semibold text-slate-900">Not monitored yet</h3>
      <p className="mt-0.5 text-sm text-slate-500">
        Search Console properties that none of your sites use.
      </p>
      <ul className="mt-3 grid gap-2 sm:grid-cols-2">
        {list.map((p) => {
          const busy = create.isPending && create.variables?.hostname === p.host;
          return (
            <li
              key={p.siteUrl}
              className="flex items-center justify-between gap-3 rounded-lg border border-dashed border-slate-300 bg-white px-3 py-2"
            >
              <span className="min-w-0 truncate text-sm text-slate-700" title={p.siteUrl}>
                {p.siteUrl}
              </span>
              {p.host !== null && (
                <button
                  type="button"
                  onClick={() => p.host && add(p.host)}
                  disabled={create.isPending}
                  aria-label={`Add ${p.host} as a site`}
                  className="inline-flex shrink-0 items-center gap-1 rounded-md px-2 py-1 max-md:min-h-11 text-sm font-medium text-blue-700 transition-colors hover:bg-blue-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 disabled:opacity-50"
                >
                  {busy ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
                  ) : (
                    <Plus className="h-3.5 w-3.5" aria-hidden />
                  )}
                  Add as a site
                </button>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
