import { useState } from 'react';
import { ChevronDown, History } from 'lucide-react';
import { Link } from 'wouter';
import { CloudOnly } from '@/components/cloud-only';
import { ReportList } from '@/components/report-list';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { reportPathFor } from '@/lib/app-paths';

interface RecentScansMenuProps {
  jobId: string;
  isAuthenticated: boolean;
}

/**
 * The page scans of this reader: of their account, or of this browser session.
 * Only on the public report, because the app has them in its sidebar.
 */
export function RecentScansMenu({ jobId, isAuthenticated }: RecentScansMenuProps) {
  // Each report has its own menu, so the menu closes when another report opens.
  const [open, setOpen] = useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="ghost" size="sm" className="-ml-3 text-slate-700">
          <History aria-hidden />
          Recent scans
          <ChevronDown aria-hidden />
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[85dvh] overflow-y-auto rounded-xl max-sm:w-[calc(100%-2rem)]">
        <div>
          <DialogTitle className="text-lg font-semibold">Recent scans</DialogTitle>
          <DialogDescription className="mt-1 text-sm text-slate-600">
            {isAuthenticated
              ? 'The page scans of your account.'
              : 'The page scans of this browser.'}
          </DialogDescription>
        </div>
        <ReportList hrefOf={(id) => reportPathFor(id, isAuthenticated)} currentId={jobId} />
        {!isAuthenticated && (
          <CloudOnly>
            <p className="border-t border-slate-200 pt-4 text-sm text-slate-600">
              <Link href="/auth" className="font-medium">
                Sign up to save
              </Link>{' '}
              these reports and open them on other devices.
            </p>
          </CloudOnly>
        )}
      </DialogContent>
    </Dialog>
  );
}
