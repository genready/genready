import { useEffect, useLayoutEffect, useState } from 'react';
import { useLocation, useSearch } from 'wouter';
import { trackEvent } from '@/lib/analytics';
import { reportTabFrom, withReportTab, type ReportTab } from '@/lib/report-tabs';

export interface ReportTabState {
  /** The tab in the address. */
  tab: ReportTab;
  /** The sections that are open on a phone. On a computer: every tab that was open. */
  open: ReadonlySet<ReportTab>;
  /** For the tab list: writes the address. */
  select: (tab: ReportTab) => void;
  /** For a section on a phone: only an opened one goes into the address. */
  toggle: (tab: ReportTab, isOpen: boolean) => void;
  /** For a link inside the report: opens the tab, and the page moves to it. */
  goTo: (tab: ReportTab) => void;
  /** A new object for each goTo(). */
  target: { tab: ReportTab } | null;
}

/** The open tab of a page report. The address has it, so a link can name it. */
export function useReportTab(available: readonly ReportTab[]): ReportTabState {
  const [, navigate] = useLocation();
  // For the update only: it decodes the query, and an encoded value would change.
  useSearch();
  const asked = reportTabFrom(window.location.search);
  const tab = available.includes(asked) ? asked : 'summary';

  const [open, setOpen] = useState<ReadonlySet<ReportTab>>(() => new Set([tab]));
  const [target, setTarget] = useState<ReportTabState['target']>(null);
  // Before the paint, so no frame shows the new tab closed. Not during the render:
  // in React 18, useSearch() above then keeps the address of the first render as the
  // last one it saw, and a return to that address does not update the page.
  useLayoutEffect(() => setOpen((now) => (now.has(tab) ? now : new Set([...now, tab]))), [tab]);

  // Summary opens with each report, so report_viewed counts it.
  useEffect(() => {
    if (tab !== 'summary') trackEvent('report_tab_viewed', { tab });
  }, [tab]);

  function select(next: ReportTab): void {
    const { pathname, search, hash } = window.location;
    // `replace`: the back button leaves the report.
    navigate(withReportTab(pathname, search, next) + hash, { replace: true });
  }

  function setSection(next: ReportTab, isOpen: boolean): void {
    setOpen((now) => new Set(isOpen ? [...now, next] : [...now].filter((id) => id !== next)));
  }

  return {
    tab,
    open,
    select,
    toggle: (next, isOpen) => {
      setSection(next, isOpen);
      if (isOpen) select(next);
    },
    goTo: (next) => {
      setSection(next, true);
      select(next);
      setTarget({ tab: next });
    },
    target,
  };
}
