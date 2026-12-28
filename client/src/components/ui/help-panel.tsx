/**
 * HelpPanel - contextual slide-out panel for report explanations.
 *
 * Content is fetched from the CMS (articles table) by metricKey.
 * Falls back to metricHelpContent for metrics without CMS articles.
 *
 * Usage:
 *   <HelpPanelProvider reportData={reportData}>
 *     const { openHelp } = useHelpPanel();
 *     <button onClick={() => openHelp('Facts & Details')}>Learn more</button>
 *   </HelpPanelProvider>
 */

import { createContext, useContext, useState, useCallback, useRef, ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import { X, BookOpen, ExternalLink, Loader2 } from 'lucide-react';
import { metricHelpContent, type MetricHelp } from '@/lib/metric-help';
import { resolveHelpKey } from '@/lib/help-aliases';
import { splitHelpSections } from '@/lib/help-sections';
import { HelpSectionsView } from '@/components/ui/help-sections-view';
import { useHelpAvailability } from '@/hooks/use-help-availability';
import { cloudPage } from '@shared/selfHostPages';

// ── Types ──────────────────────────────────────────────────────────────────

export type HelpArticleId = string;

interface CmsHelpArticle {
  title: string;
  slug: string;
  content: string; // HTML from CMS
  excerpt: string | null;
}

/** Report data passed to the provider for "Your Result" context */
export interface HelpReportData {
  [metricKey: string]: {
    value: string;
    summary: string;
  };
}

// ── Context ────────────────────────────────────────────────────────────────

interface HelpPanelContextValue {
  openHelp: (articleId: HelpArticleId) => void;
  closeHelp: () => void;
}

const HelpPanelContext = createContext<HelpPanelContextValue>({
  openHelp: () => {},
  closeHelp: () => {},
});

export function useHelpPanel() {
  return useContext(HelpPanelContext);
}

// ── Provider ───────────────────────────────────────────────────────────────

interface HelpPanelProviderProps {
  children: ReactNode;
  reportData?: HelpReportData;
}

export function HelpPanelProvider({ children, reportData }: HelpPanelProviderProps) {
  // Warm the help-key cache at provider mount rather than at first button
  // render. Without this the query only fires when a LearnMore mounts, which
  // on the domain report means after a user expands an issue card - and any
  // CMS-only metric's button then pops in late.
  useHelpAvailability();
  // The article id outlives `open`, so the panel keeps its content while it slides out.
  const [activeId, setActiveId] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  // "Learn more" buttons are not Radix triggers, so the dialog cannot find its
  // way back on close. Remember the button that opened it.
  const openerRef = useRef<HTMLElement | null>(null);

  const openHelp = useCallback((id: HelpArticleId) => {
    openerRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setActiveId(id);
    setOpen(true);
  }, []);
  const closeHelp = useCallback(() => setOpen(false), []);

  return (
    <HelpPanelContext.Provider value={{ openHelp, closeHelp }}>
      {children}
      <HelpPanel
        activeId={activeId}
        open={open}
        onClose={closeHelp}
        openerRef={openerRef}
        reportData={reportData}
      />
    </HelpPanelContext.Provider>
  );
}

// ── CMS fetch hook ─────────────────────────────────────────────────────────

function useCmsHelp(metricKey: string | null) {
  return useQuery<CmsHelpArticle>({
    queryKey: ['/api/help', metricKey],
    queryFn: async () => {
      const res = await fetch(`/api/help/${encodeURIComponent(metricKey!)}`);
      if (!res.ok) throw new Error('Not found');
      return res.json();
    },
    enabled: !!metricKey,
    staleTime: Infinity,
    gcTime: 1000 * 60 * 60, // keep in cache for 1hr
    retry: false,
  });
}

// ── Panel UI ───────────────────────────────────────────────────────────────

function HelpPanel({
  activeId,
  open,
  onClose,
  openerRef,
  reportData,
}: {
  activeId: string | null;
  open: boolean;
  onClose: () => void;
  openerRef: React.RefObject<HTMLElement | null>;
  reportData?: HelpReportData;
}) {
  const {
    data: cmsArticle,
    isLoading,
    isError,
  } = useCmsHelp(activeId ? resolveHelpKey(activeId) : null);

  // Fallback to metric-help for metrics without CMS content
  const metricHelp: MetricHelp | null = activeId ? (metricHelpContent[activeId] ?? null) : null;

  const hasCmsContent = !!cmsArticle;
  const hasFallback = !!metricHelp;
  const hasContent = hasCmsContent || hasFallback;

  const title = cmsArticle?.title ?? metricHelp?.title ?? activeId ?? 'Help';
  const helpSlug = cmsArticle?.slug ?? metricHelp?.helpSlug;

  // Report context for this metric
  const reportContext = activeId && reportData ? reportData[activeId] : null;

  // A Radix dialog moves focus into the panel, keeps Tab inside it, closes on
  // Escape, returns focus to the button that opened it, and takes the closed
  // panel out of the tab order.
  return (
    <DialogPrimitive.Root open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="print-hide fixed inset-0 bg-black/20 z-40 data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0" />
        {/* print-hide: fixed elements repeat on every printed page, so the drawer
            would bleed a grey band down the right edge of every PDF page. */}
        <DialogPrimitive.Content
          className="print-hide fixed top-0 right-0 h-full w-full sm:w-[480px] max-w-full bg-white shadow-2xl z-50 flex flex-col duration-300 data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:slide-out-to-right data-[state=open]:slide-in-from-right"
          aria-describedby={undefined}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            openerRef.current?.focus();
          }}
        >
          <DialogPrimitive.Title className="sr-only">{title}</DialogPrimitive.Title>
          {/* Header */}
          <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200 bg-slate-50 flex-shrink-0">
            <div className="flex items-center gap-2">
              <BookOpen className="w-4 h-4 text-blue-600" />
              <span className="text-xs font-semibold text-slate-500 uppercase tracking-wide">
                GenReady Docs
              </span>
            </div>
            <DialogPrimitive.Close
              className="inline-flex items-center justify-center p-1.5 max-md:h-11 max-md:w-11 rounded-md hover:bg-slate-200 transition-colors text-slate-500"
              aria-label="Close help panel"
            >
              <X className="w-4 h-4" />
            </DialogPrimitive.Close>
          </div>

          {/* Content */}
          <div className="flex-1 overflow-y-auto">
            {isLoading ? (
              <div className="px-5 py-5">
                <div className="mb-5">
                  <div className="h-6 w-3/4 bg-slate-200 rounded animate-pulse" />
                  <div className="h-3 w-1/4 bg-slate-100 rounded animate-pulse mt-2" />
                </div>
                <div className="space-y-3">
                  <div className="h-4 bg-slate-100 rounded animate-pulse" />
                  <div className="h-4 bg-slate-100 rounded animate-pulse w-5/6" />
                  <div className="h-4 bg-slate-100 rounded animate-pulse w-4/6" />
                  <div className="h-20 bg-slate-50 rounded animate-pulse mt-4" />
                  <div className="h-4 bg-slate-100 rounded animate-pulse" />
                  <div className="h-4 bg-slate-100 rounded animate-pulse w-3/4" />
                </div>
              </div>
            ) : hasCmsContent ? (
              <div className="px-5 py-5">
                <div className="mb-5">
                  <h2 className="text-lg font-bold text-slate-900 leading-snug">
                    {cmsArticle.title}
                  </h2>
                </div>

                {/* Your Result card */}
                {reportContext && (
                  <div className="mb-5 p-3.5 bg-blue-50 border border-blue-200 rounded-lg">
                    <p className="text-xs font-semibold text-blue-700 uppercase tracking-wide mb-1">
                      Your Result
                    </p>
                    <p className="text-sm font-bold text-blue-900">{reportContext.value}</p>
                    <p className="text-xs text-blue-700 mt-1">{reportContext.summary}</p>
                  </div>
                )}

                {/* CMS HTML content */}
                <HelpSectionsView sections={splitHelpSections(cmsArticle.content)} />
              </div>
            ) : hasFallback ? (
              <div className="px-5 py-5">
                <div className="mb-5">
                  <h2 className="text-lg font-bold text-slate-900 leading-snug">
                    {metricHelp!.title}
                  </h2>
                </div>

                {/* Your Result card */}
                {reportContext && (
                  <div className="mb-5 p-3.5 bg-blue-50 border border-blue-200 rounded-lg">
                    <p className="text-xs font-semibold text-blue-700 uppercase tracking-wide mb-1">
                      Your Result
                    </p>
                    <p className="text-sm font-bold text-blue-900">{reportContext.value}</p>
                    <p className="text-xs text-blue-700 mt-1">{reportContext.summary}</p>
                  </div>
                )}

                <div className="space-y-6 text-sm text-slate-700 leading-relaxed">
                  <p className="font-medium text-slate-600">{metricHelp!.description}</p>
                  <HelpSectionsView
                    sections={{
                      lead: '',
                      whatItMeasures: metricHelp!.whatItMeasures,
                      whyItMattersForAI: metricHelp!.whyItMattersForAI,
                      howToImprove: metricHelp!.howToImprove,
                      extra: metricHelp!.extra ?? '',
                    }}
                  />
                </div>
              </div>
            ) : (
              <div className="flex items-center justify-center h-full text-slate-400 text-sm">
                {isError ? 'Article not available' : 'No article selected'}
              </div>
            )}
          </div>

          {/* Footer */}
          <div className="px-5 py-3 border-t border-slate-200 bg-slate-50 flex-shrink-0">
            {helpSlug ? (
              <a
                href={cloudPage(`/help/${helpSlug}`)}
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center gap-1.5 text-xs text-blue-600 hover:text-blue-800 font-medium"
              >
                <ExternalLink className="w-3 h-3" />
                Read full article →
              </a>
            ) : (
              <a
                href={cloudPage('/help')}
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center gap-1.5 text-xs text-blue-600 hover:text-blue-800 font-medium"
              >
                <ExternalLink className="w-3 h-3" />
                View all help articles
              </a>
            )}
          </div>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
