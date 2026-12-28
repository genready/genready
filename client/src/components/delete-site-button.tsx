/**
 * "Delete site" in the settings of a site, with a question before it.
 *
 * Deleting archives the domain server-side: it leaves the sites list, its
 * dashboard and old URLs stop resolving, and the plan slot frees up. The
 * single-page reports it produced stay in the user's history.
 */
import { useLocation } from 'wouter';
import { Trash2 } from 'lucide-react';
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
import { Button, buttonVariants } from '@/components/ui/button';
import { useToast } from '@/hooks/use-toast';
import { SITES_PATH } from '@/lib/app-paths';
import { useDeleteDomain } from '../hooks/use-domains';
import { ownText } from '@shared/planSentences';

interface DeleteSiteButtonProps {
  domainId: string;
  hostname: string;
}

export function deleteSiteCopy(hostname: string): { title: string; description: string } {
  return {
    title: `Delete ${hostname}?`,
    description:
      `The site, its site scans and its Site Health Reports are removed from your account` +
      // A self-hosted copy verifies no site and has no plan.
      ownText(', and its verification is released. This frees a site slot on your plan. ', '. ') +
      `Reports for individual pages stay in your history. You can add ${hostname} again later` +
      ownText(', but it will need to be verified again.', '.'),
  };
}

export function DeleteSiteButton({ domainId, hostname }: DeleteSiteButtonProps) {
  const del = useDeleteDomain(domainId);
  const [, navigate] = useLocation();
  const { toast } = useToast();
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
    <AlertDialog>
      <AlertDialogTrigger asChild>
        <Button
          type="button"
          variant="outline"
          className="text-red-700 hover:bg-red-50 hover:text-red-800"
          disabled={del.isPending}
          data-testid="button-delete-site"
        >
          <Trash2 aria-hidden />
          {del.isPending ? 'Deleting…' : 'Delete site'}
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{copy.title}</AlertDialogTitle>
          <AlertDialogDescription>{copy.description}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction
            className={buttonVariants({ variant: 'destructive' })}
            onClick={confirm}
            data-testid="button-confirm-delete-site"
          >
            Delete site
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
