import { useEffect, useRef, type ReactNode, type RefObject } from 'react';
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from '@/components/ui/accordion';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useAfterFirstPaint } from '@/hooks/use-after-first-paint';
import { useIsMobile } from '@/hooks/use-mobile';
import { REPORT_TABS, type ReportTab } from '@/lib/report-tabs';
import { cn } from '@/lib/utils';
import type { ReportTabState } from './use-report-tab';

/** History waits until it opens: its chart is a large download. */
const ONLY_WHEN_OPEN: ReadonlySet<ReportTab> = new Set(['history']);

interface ReportTabsProps {
  state: ReportTabState;
  /** The tabs of this report. A tab without content does not show. */
  contents: Partial<Record<ReportTab, ReactNode>>;
}

/**
 * The parts of a page report: tabs on a computer, sections on a phone. A closed
 * part stays in the page, so print has it (`.report-part` in index.css).
 */
export function ReportTabs({ state, contents }: ReportTabsProps) {
  const isMobile = useIsMobile();
  // The open part paints first. The other ones are long and nobody sees them yet.
  const showsAll = useAfterFirstPaint(true);
  const parts = REPORT_TABS.filter(({ id }) => id in contents).map(({ id, label }) => {
    const isOpen = state.open.has(id);
    return {
      id,
      label,
      isOpen,
      content: isOpen || (showsAll && !ONLY_WHEN_OPEN.has(id)) ? contents[id] : null,
    };
  });
  const targetHeading = useTargetHeading(state.target);
  const View = isMobile ? Sections : TabList;
  return <View state={state} parts={parts} targetHeading={targetHeading} />;
}

/** After a link inside the report: brings the opened part into view and gives it the focus. */
function useTargetHeading(target: ReportTabState['target']): RefObject<HTMLHeadingElement> {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (!target) return;
    heading.current?.scrollIntoView({ block: 'start' });
    heading.current?.focus({ preventScroll: true });
  }, [target]);
  return heading;
}

/** Print shows every part with content. A History that was never open has none. */
const printed = (content: ReactNode) => (content ? 'report-part' : 'print:hidden');

interface ViewProps {
  state: ReportTabState;
  parts: { id: ReportTab; label: string; isOpen: boolean; content: ReactNode }[];
  targetHeading: RefObject<HTMLHeadingElement>;
}

function TabList({ state, parts, targetHeading }: ViewProps) {
  return (
    <Tabs value={state.tab} onValueChange={(value) => state.select(value as ReportTab)}>
      <TabsList
        role="radiogroup"
        aria-label="Report"
        className="flex h-auto w-full flex-wrap justify-start gap-x-1 rounded-none border-b border-slate-200 bg-transparent p-0 print:hidden"
      >
        {parts.map(({ id, label }) => (
          <TabsTrigger
            key={id}
            value={id}
            className="-mb-px h-11 rounded-none rounded-t-lg border-b-2 border-transparent px-3 hover:bg-slate-100 has-[:checked]:border-primary has-[:checked]:bg-transparent has-[:checked]:font-semibold has-[:checked]:text-link has-[:checked]:shadow-none"
          >
            {label}
          </TabsTrigger>
        ))}
      </TabsList>
      {parts.map(({ id, label, content }) => (
        <TabsContent key={id} value={id} className={cn(printed(content), 'mt-6')}>
          <h2
            ref={id === state.target?.tab ? targetHeading : undefined}
            tabIndex={-1}
            className="sr-only scroll-mt-20 print:not-sr-only print:mb-4 print:text-xl print:font-bold"
          >
            {label}
          </h2>
          {content}
        </TabsContent>
      ))}
    </Tabs>
  );
}

function Sections({ state, parts, targetHeading }: ViewProps) {
  return (
    <Accordion type="multiple" className="border-t border-slate-200">
      {parts.map(({ id, label, isOpen, content }) => (
        <AccordionItem
          key={id}
          open={isOpen}
          // The search of the browser can open a section too.
          onToggle={(event) => {
            const now = event.currentTarget.open;
            if (now !== isOpen) state.toggle(id, now);
          }}
          className={printed(content)}
        >
          <AccordionTrigger
            className="min-h-14 text-slate-900"
            onClick={(event) => {
              // React sets `open`, so a late answer cannot close the section again.
              event.preventDefault();
              state.toggle(id, !isOpen);
            }}
          >
            <h2
              ref={id === state.target?.tab ? targetHeading : undefined}
              tabIndex={-1}
              className="scroll-mt-4 text-lg font-semibold focus:outline-none"
            >
              {label}
            </h2>
          </AccordionTrigger>
          <AccordionContent className="pb-8 pt-1 text-base">{content}</AccordionContent>
        </AccordionItem>
      ))}
    </Accordion>
  );
}

/** The cards of a part, with the same space between them. The cards bring margins of their own. */
export function PartCards({ children }: { children: ReactNode }) {
  return (
    <div className="grid gap-8 [&>*]:mb-0 [&>*]:mt-0 [&>*]:min-w-0 [&>:empty]:hidden">
      {children}
    </div>
  );
}

/** A part that this report has no data for. */
export function NoData({ children }: { children: string }) {
  return (
    <p className="rounded-xl border border-slate-200 bg-white p-6 text-slate-600">{children}</p>
  );
}
