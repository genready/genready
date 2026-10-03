/**
 * Delete a site from the account. Sits at the very bottom of the domain
 * dashboard, below the PDF client name, so it is findable but never in the
 * way. The domain is archived server-side: it leaves the sites list, its
 * dashboard and old URLs stop resolving, and the plan slot frees up. The
 * single-page reports it produced stay in the user's history.
 */
import { useLocation } from 'wouter';
import { Loader2, Trash2 } from 'lucide-react';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog';
import { useToast } from '@/hooks/use-toast';
import { useDeleteDomain } from '../hooks/use-domains';

interface DomainDeleteSectionProps {
  domainId: string;
  hostname: string;
}

export function DomainDeleteSection({ domainId, hostname }: DomainDeleteSectionProps) {
  const del = useDeleteDomain(domainId);
  const [, navigate] = useLocation();
  const { toast } = useToast();

  const confirm = () =>
    del.mutate(undefined, {
      onSuccess: () => {
        toast({ title: 'Site deleted', description: `${hostname} was removed from your sites.` });
        navigate('/domains');
      },
      onError: () =>
        toast({
          title: 'Could not delete the site',
          description: 'Nothing was changed. Try again in a moment.',
          variant: 'destructive',
        }),
    });

  return (
    <section
      className="mt-6 pt-4 border-t border-slate-200 flex flex-wrap items-center gap-x-3 gap-y-1.5"
      aria-labelledby="delete-site-label"
      data-testid="domain-delete-section"
    >
      <h3 id="delete-site-label" className="text-xs font-medium text-slate-600">
        Delete site
      </h3>
      <p className="text-xs text-slate-500 flex-1 min-w-[14rem]">
        Removes {hostname} and its site analyses from your sites, and frees a site slot on your
        plan.
      </p>
      <AlertDialog>
        <AlertDialogTrigger asChild>
          <button
            type="button"
            disabled={del.isPending}
            className="inline-flex items-center gap-1.5 rounded-md border border-red-200 px-2.5 py-1 text-xs font-medium text-red-700 hover:bg-red-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-red-600 disabled:opacity-50"
            data-testid="button-delete-site"
          >
            {del.isPending ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
            ) : (
              <Trash2 className="h-3.5 w-3.5" aria-hidden />
            )}
            Delete site
          </button>
        </AlertDialogTrigger>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete {hostname}?</AlertDialogTitle>
            <AlertDialogDescription>
              The site, its site analyses and its Site Health Reports are removed from your account,
              and its verification is released. Reports for individual pages stay in your history.
              You can add {hostname} again later, but it will need to be verified again.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction className="bg-red-600 hover:bg-red-700" onClick={confirm}>
              Delete site
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}
