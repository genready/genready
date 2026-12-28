import { useRef } from 'react';
import { Link } from 'wouter';
import { Copy, MoreHorizontal, Trash2 } from 'lucide-react';
import { ScoreBadge } from '@/components/score-badge';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { useToast } from '@/hooks/use-toast';
import { publicReportPath } from '@/lib/app-paths';
import { reportRowLabel } from '@/lib/sidebar-report-label';
import type { AnalysisReport } from '@shared/schemas/reports';

function overallScore({ status, finalScores }: AnalysisReport): number | null {
  if (status !== 'complete') return null;
  const scores = finalScores as { overall?: unknown; overall_score?: unknown } | null;
  // An old report has the second name.
  const score = scores?.overall ?? scores?.overall_score;
  return typeof score === 'number' ? Math.round(score) : null;
}

/** The day of a finished scan, or what the scan does now. */
function stateOf({ status, createdAt }: AnalysisReport): string {
  if (status === 'failed') return 'Failed';
  if (status !== 'complete') return 'Scanning';
  if (!createdAt) return '';
  return new Date(createdAt).toLocaleDateString('en-US', { dateStyle: 'medium' });
}

/** The address without https:// and www: "example.com/pricing". */
export function reportName(url: string): string {
  const { path, domain } = reportRowLabel(url);
  return `${domain}${path ?? ''}`;
}

interface ReportListRowProps {
  report: AnalysisReport;
  href: string;
  current: boolean;
  onDelete: () => void;
}

export function ReportListRow({ report, href, current, onDelete }: ReportListRowProps) {
  const { path, domain } = reportRowLabel(report.url);
  const details = [path && domain, stateOf(report)].filter(Boolean).join(', ');
  return (
    <li
      data-testid="report-row"
      className="flex items-center transition-colors hover:bg-slate-50 has-[[aria-current]]:bg-blue-50"
    >
      <Link
        href={href}
        data-button=""
        title={report.url}
        aria-current={current ? 'page' : undefined}
        className="flex min-h-11 min-w-0 flex-1 items-center gap-3 rounded-xl py-2.5 pl-3 text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring sm:pl-4"
      >
        <ScoreBadge value={overallScore(report)} />{' '}
        {/* In a narrow place the details go to a second line. */}
        <span className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-4">
          <span className="min-w-0 flex-1 basis-40 truncate font-medium">{path ?? domain}</span>{' '}
          <span className="max-w-full truncate text-sm text-slate-600">{details}</span>
        </span>
      </Link>
      <RowActions report={report} onDelete={onDelete} />
    </li>
  );
}

function RowActions({ report, onDelete }: Pick<ReportListRowProps, 'report' | 'onDelete'>) {
  const { toast } = useToast();
  const wantsDelete = useRef(false);

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(
        `${window.location.origin}${publicReportPath(report.id)}`,
      );
      toast({ title: 'Link copied', description: 'Everyone with the link can read the report.' });
    } catch {
      toast({
        title: 'Could not copy the link',
        description: 'Your browser did not allow it. Open the report and copy its address.',
        variant: 'destructive',
      });
    }
  }

  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          className="mx-1 h-11 w-11 shrink-0 text-slate-600 md:h-9 md:w-9"
          aria-label={`Actions for ${reportName(report.url)}`}
        >
          <MoreHorizontal aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        onCloseAutoFocus={() => {
          // The question opens when the menu is gone, so the focus comes back to this button.
          if (!wantsDelete.current) return;
          wantsDelete.current = false;
          onDelete();
        }}
      >
        <DropdownMenuItem
          className="min-h-11 cursor-pointer gap-2.5 md:min-h-9"
          onSelect={() => void copyLink()}
        >
          <Copy aria-hidden="true" className="h-4 w-4" />
          Copy link
        </DropdownMenuItem>
        <DropdownMenuItem
          className="min-h-11 cursor-pointer gap-2.5 text-red-700 focus:text-red-700 md:min-h-9"
          onSelect={() => {
            wantsDelete.current = true;
          }}
        >
          <Trash2 aria-hidden="true" className="h-4 w-4" />
          Delete
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
