import { useEffect, useRef, type ReactNode, type RefObject } from 'react';
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from '@/components/ui/accordion';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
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
    // A section that was closed on a phone can still be the tab of the address.
    const isOpen = state.open.has(id) || (!isMobile && id === state.tab);
    return {
      id,
      label,
      isOpen,
      content: isOpen || (showsAll && !ONLY_WHEN_OPEN.has(id)) ? contents[id] : null,
    };
  });
  const targetHeading = useTargetHeading(state.target);
  // One structure for both widths: when a phone turns, the parts keep what a person typed.
  return (
    <Tabs value={state.tab} onValueChange={(value) => state.select(value as ReportTab)}>
      {!isMobile && <TabRow parts={parts} />}
      <Accordion type="multiple" className={cn(isMobile && 'border-t border-slate-200')}>
        {parts.map((part) => (
          <Part
            key={part.id}
            part={part}
            state={state}
            isMobile={isMobile}
            headingRef={part.id === state.target?.tab ? targetHeading : undefined}
          />
        ))}
      </Accordion>
    </Tabs>
  );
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

interface ReportPart {
  id: ReportTab;
  label: string;
  /** On a phone. On a computer only the tab of the address shows. */
  isOpen: boolean;
  content: ReactNode;
}

function TabRow({ parts }: { parts: ReportPart[] }) {
  return (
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
  );
}

interface PartProps {
  part: ReportPart;
  state: ReportTabState;
  isMobile: boolean;
  headingRef?: RefObject<HTMLHeadingElement>;
}

/** A section that opens and closes on a phone, and the panel of a tab on a computer. */
function Part({ part: { id, label, isOpen, content }, state, isMobile, headingRef }: PartProps) {
  return (
    <AccordionItem
      open={isMobile ? isOpen : true}
      // The search of the browser can open a section too.
      onToggle={(event) => {
        const now = event.currentTarget.open;
        if (isMobile && now !== isOpen) state.toggle(id, now);
      }}
      className={cn(
        // Print shows every part with content. A History that was never open has none.
        content ? 'report-part' : 'print:hidden',
        !isMobile && 'mt-6 border-b-0',
        !isMobile && id !== state.tab && 'hidden',
      )}
    >
      {isMobile ? (
        <SectionHead
          label={label}
          headingRef={headingRef}
          onPress={() => state.toggle(id, !isOpen)}
        />
      ) : (
        <PanelHead label={label} headingRef={headingRef} />
      )}
      <AccordionContent className={isMobile ? 'pb-8 pt-1 text-base' : 'p-0 text-base'}>
        {content}
      </AccordionContent>
    </AccordionItem>
  );
}

interface HeadProps {
  label: string;
  headingRef?: RefObject<HTMLHeadingElement>;
}

function SectionHead({ label, headingRef, onPress }: HeadProps & { onPress: () => void }) {
  return (
    <AccordionTrigger
      className="min-h-14 text-slate-900"
      onClick={(event) => {
        // React sets `open`, so a late answer cannot close the section again.
        event.preventDefault();
        onPress();
      }}
    >
      <h2
        ref={headingRef}
        tabIndex={-1}
        className="scroll-mt-4 text-lg font-semibold focus:outline-none"
      >
        {label}
      </h2>
    </AccordionTrigger>
  );
}

/** The tab has the name already, so the heading is for screen readers and for print. */
function PanelHead({ label, headingRef }: HeadProps) {
  return (
    <>
      {/* Without a summary the browser shows its own, with the word "Details". */}
      <summary className="hidden" />
      <h2
        ref={headingRef}
        tabIndex={-1}
        className="sr-only scroll-mt-20 print:not-sr-only print:mb-4 print:text-xl print:font-bold"
      >
        {label}
      </h2>
    </>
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
