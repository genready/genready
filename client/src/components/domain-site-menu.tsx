/**
 * The "..." site menu at the right end of the domain identity bar. It holds
 * the rare, destructive site actions (today: delete), so they sit in one
 * place in every state of the site page - setup, running, report, failed -
 * and never next to a primary action such as "Start analysis".
 *
 * Deleting archives the domain server-side: it leaves the sites list, its
 * dashboard and old URLs stop resolving, and the plan slot frees up. The
 * single-page reports it produced stay in the user's history.
 */
import { useState } from 'react';
import { useLocation } from 'wouter';
import { Loader2, MoreHorizontal, Trash2 } from 'lucide-react';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { useToast } from '@/hooks/use-toast';
import { SITES_PATH } from '@/lib/app-paths';
import { useDeleteDomain } from '../hooks/use-domains';
import { ownText } from '@shared/planSentences';

interface DomainSiteMenuProps {
  domainId: string;
  hostname: string;
}

export function deleteSiteCopy(hostname: string): { title: string; description: string } {
  return {
    title: `Delete ${hostname}?`,
    description:
      `The site, its site analyses and its Site Health Reports are removed from your account` +
      // A self-hosted copy verifies no site and has no plan.
      ownText(', and its verification is released. This frees a site slot on your plan. ', '. ') +
      `Reports for individual pages stay in your history. You can add ${hostname} again later` +
      ownText(', but it will need to be verified again.', '.'),
  };
}

export function DomainSiteMenu({ domainId, hostname }: DomainSiteMenuProps) {
  const del = useDeleteDomain(domainId);
  const [, navigate] = useLocation();
  const { toast } = useToast();
  const [confirmOpen, setConfirmOpen] = useState(false);
  const copy = deleteSiteCopy(hostname);

  const confirm = () =>
    del.mutate(undefined, {
      onSuccess: () => {
        toast({ title: 'Site deleted', description: `${hostname} was removed from your sites.` });
        navigate(SITES_PATH);
      },
      onError: () =>
        toast({
          title: 'Could not delete the site',
          description: 'Nothing was changed. Try again in a moment.',
          variant: 'destructive',
        }),
    });

  return (
    <>
      {/* modal={false}: a modal menu that opens a modal dialog can leave
          pointer-events: none on <body> after both close (Radix). */}
      <DropdownMenu modal={false}>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            disabled={del.isPending}
            className="shrink-0 rounded-lg p-1.5 text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 disabled:opacity-50 data-[state=open]:bg-slate-100 data-[state=open]:text-slate-900"
            aria-label={`Site actions for ${hostname}`}
            data-testid="button-site-menu"
          >
            {del.isPending ? (
              <Loader2 className="h-5 w-5 animate-spin" aria-hidden />
            ) : (
              <MoreHorizontal className="h-5 w-5" aria-hidden />
            )}
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-44">
          <DropdownMenuItem
            className="text-red-600 focus:bg-red-50 focus:text-red-700"
            onSelect={() => setConfirmOpen(true)}
            data-testid="button-delete-site"
          >
            <Trash2 className="mr-2 h-4 w-4" aria-hidden />
            Delete site…
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      <AlertDialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{copy.title}</AlertDialogTitle>
            <AlertDialogDescription>{copy.description}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="bg-red-600 hover:bg-red-700"
              onClick={confirm}
              data-testid="button-confirm-delete-site"
            >
              Delete site
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
