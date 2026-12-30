import { useId, type ReactNode } from 'react';
import { Link } from 'wouter';
import { ChevronDown, Loader2 } from 'lucide-react';
import { ScoreBadge } from '@/components/score-badge';
import type { AppMenu } from '@/hooks/use-app-menu';
import { openSitePart } from '@/lib/app-nav';
import { appReportPath, reportIdIn, SCANS_PATH, sitePath, SITES_PATH } from '@/lib/app-paths';
import { isRunning, overallScore, reportState, type ReportRow } from '@/lib/report-row';
import { SIDEBAR_LIST_MAX, withOpenItem } from '@/lib/sidebar-lists';
import { reportRowLabel } from '@/lib/sidebar-report-label';
import { cn } from '@/lib/utils';
import { rowClass } from './sidebar-row';

const itemClass = cn(
  rowClass,
  'group gap-2 px-1.5 text-sm text-slate-700 aria-[current=true]:bg-blue-50 aria-[current=true]:font-semibold aria-[current=true]:text-link',
);
/** One size for a score and for a state, so the names start on one line. */
const badgeClass =
  'flex h-7 w-8 shrink-0 items-center justify-center rounded-md px-0 text-xs font-bold';
const DAY = { month: 'short', day: 'numeric' } as const;

interface ExpandableProps {
  /** The entry of the list itself: it opens the page with all items. */
  entry: ReactNode;
  /** What the button opens, for a screen reader: "List of sites". */
  label: string;
  open: boolean;
  onToggle: () => void;
  /** "See all 23 sites", when the list does not have them all. */
  all?: { href: string; label: string };
  children: ReactNode;
}

/** An entry with a button that opens the list below it. */
export function Expandable({ entry, label, open, onToggle, all, children }: ExpandableProps) {
  const listId = useId();
  return (
    <li>
      <div className="flex items-center gap-0.5">
        {entry}
        <button
          type="button"
          aria-label={label}
          aria-expanded={open}
          aria-controls={listId}
          onClick={onToggle}
          className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-slate-600 hover:bg-slate-100 hover:text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring md:h-10 md:w-8"
        >
          <ChevronDown
            aria-hidden="true"
            className={cn(
              'h-4 w-4 transition-transform motion-reduce:transition-none',
              !open && '-rotate-90',
            )}
          />
        </button>
      </div>
      {open && (
        <ul id={listId} aria-label={label} className="mb-2">
          {children}
          {all && (
            <li>
              <Link
                href={all.href}
                data-button=""
                className={cn(rowClass, 'px-2 text-sm text-link')}
              >
                {all.label}
              </Link>
            </li>
          )}
        </ul>
      )}
    </li>
  );
}

export function SiteItems({ menu }: { menu: AppMenu }) {
  const { sites = [], site, location, hiddenParts } = menu;
  const part = openSitePart(location, hiddenParts);
  return withOpenItem(sites, site).map(({ id, hostname, latestScore }) => (
    <li key={id}>
      <Link
        href={sitePath(id, part)}
        data-button=""
        title={hostname}
        aria-current={id === site?.id ? 'true' : undefined}
        className={itemClass}
      >
        <ScoreBadge value={latestScore} className={badgeClass} />{' '}
        <span className="truncate">{hostname}</span>
      </Link>
    </li>
  ));
}

/** The page scans of the sidebar: the newest ones, with the open one. */
export function sidebarScans({ scans, openReport }: AppMenu): ReportRow[] {
  return withOpenItem(scans?.reports ?? [], openReport);
}

/** The score of a page scan, or a sign that it runs, failed or was cancelled. */
function ScanBadge({ report }: { report: ReportRow }) {
  if (report.status === 'failed') {
    return (
      <span className={cn(badgeClass, 'bg-red-50 text-red-700')}>
        <span className="sr-only">Failed</span>
        <span aria-hidden="true">!</span>
      </span>
    );
  }
  if (report.status === 'cancelled') {
    return (
      <span className={cn(badgeClass, 'bg-slate-100 text-slate-600')}>
        <span className="sr-only">Cancelled</span>
        <span aria-hidden="true">-</span>
      </span>
    );
  }
  if (isRunning(report)) {
    return (
      <span className={cn(badgeClass, 'bg-blue-50 text-link')}>
        <span className="sr-only">Scanning</span>
        <Loader2
          aria-hidden="true"
          className="h-3.5 w-3.5 animate-spin motion-reduce:animate-none"
        />
      </span>
    );
  }
  return <ScoreBadge value={overallScore(report)} className={badgeClass} />;
}

export function ScanItems({ menu }: { menu: AppMenu }) {
  const openId = reportIdIn(menu.location);
  // In a site, its part "Pages" is the open page.
  const mark = menu.nav.area === 'site' ? 'true' : 'page';
  return sidebarScans(menu).map((report) => {
    const { path, domain } = reportRowLabel(report.url);
    const state = reportState(report, DAY);
    return (
      <li key={report.id}>
        <Link
          href={appReportPath(report.id)}
          data-button=""
          title={`${report.url}\n${state}`}
          aria-current={report.id === openId ? mark : undefined}
          className={itemClass}
        >
          <ScanBadge report={report} />{' '}
          <span className="fade-end min-w-0 flex-1 overflow-hidden whitespace-nowrap">
            {path ?? domain}{' '}
            {path && (
              <span className="ml-0.5 text-[13px] font-normal text-slate-500 group-hover:text-slate-600 group-aria-[current]:text-slate-600">
                {domain}
              </span>
            )}
            {report.status === 'complete' && <span className="sr-only">, {state}</span>}
          </span>
        </Link>
      </li>
    );
  });
}

export function allSites(count: number | undefined) {
  if (!count || count <= SIDEBAR_LIST_MAX) return undefined;
  return { href: SITES_PATH, label: `See all ${count.toLocaleString('en-US')} sites` };
}

export function allScans(count: number | undefined) {
  if (!count || count <= SIDEBAR_LIST_MAX) return undefined;
  return { href: SCANS_PATH, label: `See all ${count.toLocaleString('en-US')} page scans` };
}
