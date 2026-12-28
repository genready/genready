import { useMutation, useQueryClient } from '@tanstack/react-query';
import { reportName } from '@/components/report-list-row';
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
import { useFocusReturn } from '@/hooks/use-focus-return';
import { useToast } from '@/hooks/use-toast';
import { forgetReport } from '@/lib/my-reports';
import { apiRequest } from '@/lib/queryClient';
import type { AnalysisReport } from '@shared/schemas/reports';
import { buttonVariants } from '@/components/ui/button';

interface DeleteReportDialogProps {
  /** The report to delete. Null: the dialog is closed. */
  report: AnalysisReport | null;
  onClose: () => void;
  /** The row of the report goes away, and the button that had the focus with it. */
  onDeleted: () => void;
}

export function DeleteReportDialog({ report, onClose, onDeleted }: DeleteReportDialogProps) {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const focusReturn = useFocusReturn();
  const remove = useMutation({
    mutationFn: (id: string) => apiRequest(`/api/report/${id}`, 'DELETE'),
    onSuccess: (_, id) => {
      onDeleted();
      toast({ title: 'Page scan deleted' });
      return forgetReport(queryClient, id);
    },
    onError: () =>
      toast({
        title: 'Could not delete the page scan',
        description: 'Nothing changed. Try again in a moment.',
        variant: 'destructive',
      }),
  });

  return (
    <AlertDialog open={report !== null} onOpenChange={(open) => !open && onClose()}>
      <AlertDialogContent {...focusReturn}>
        <AlertDialogHeader>
          <AlertDialogTitle>Delete this page scan?</AlertDialogTitle>
          <AlertDialogDescription className="break-words">
            The report of {report && reportName(report.url)} goes away for good, and links to it
            stop working.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction
            className={buttonVariants({ variant: 'destructive' })}
            onClick={() => report && remove.mutate(report.id)}
          >
            Delete scan
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
