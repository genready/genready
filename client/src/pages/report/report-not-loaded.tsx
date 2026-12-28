import { Link } from 'wouter';
import { AppPage } from '@/components/app-page';
import { Button } from '@/components/ui/button';
import { useDashboardContext } from '@/contexts/dashboard-context';
import { SCANS_PATH } from '@/lib/app-paths';
import { ApiError } from '@/lib/queryClient';

/** 404: no such report. 400: the address has no report id. Every other answer says nothing about it. */
const NOT_THERE = new Set([400, 404]);

interface ReportNotLoadedProps {
  error: Error;
  onRetry: () => void;
}

export function ReportNotLoaded({ error, onRetry }: ReportNotLoadedProps) {
  const { insideDashboard } = useDashboardContext();
  if (error instanceof ApiError && NOT_THERE.has(error.status)) {
    return (
      <AppPage
        title="Report not found"
        intro="This report may have been deleted, or the address is not complete."
      >
        <Button asChild variant="outline">
          <Link href={insideDashboard ? SCANS_PATH : '/'}>
            {insideDashboard ? 'Back to your page scans' : 'Back to the start page'}
          </Link>
        </Button>
      </AppPage>
    );
  }
  return (
    <AppPage
      title="Could not load this report"
      intro="The server did not answer, or the connection was lost."
    >
      <Button onClick={onRetry}>Try again</Button>
    </AppPage>
  );
}
