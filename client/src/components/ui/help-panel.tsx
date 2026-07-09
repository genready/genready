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

import { createContext, useContext, useState, useCallback, ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { X, BookOpen, ExternalLink, Loader2 } from 'lucide-react';
import { metricHelpContent, type MetricHelp } from '@/lib/metric-help';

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
  const [activeId, setActiveId] = useState<string | null>(null);

  const openHelp = useCallback((id: HelpArticleId) => setActiveId(id), []);
  const closeHelp = useCallback(() => setActiveId(null), []);

  return (
    <HelpPanelContext.Provider value={{ openHelp, closeHelp }}>
      {children}
      <HelpPanel activeId={activeId} onClose={closeHelp} reportData={reportData} />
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
  onClose,
  reportData,
}: {
  activeId: string | null;
  onClose: () => void;
  reportData?: HelpReportData;
}) {
  const { data: cmsArticle, isLoading, isError } = useCmsHelp(activeId);

  // Fallback to metric-help for metrics without CMS content
  const metricHelp: MetricHelp | null = activeId ? (metricHelpContent[activeId] ?? null) : null;

  const hasCmsContent = !!cmsArticle;
  const hasFallback = !!metricHelp;
  const hasContent = hasCmsContent || hasFallback;

  const title = cmsArticle?.title ?? metricHelp?.title ?? activeId ?? 'Help';
  const helpSlug = cmsArticle?.slug ?? metricHelp?.helpSlug;

  // Report context for this metric
  const reportContext = activeId && reportData ? reportData[activeId] : null;

  return (
    <>
      {/* Backdrop */}
      {activeId && (
        <div
          className="print-hide fixed inset-0 bg-black/20 z-40 transition-opacity"
          onClick={onClose}
          aria-hidden
        />
      )}

      {/* Slide-out panel. print-hide: fixed elements repeat on every printed
          page, so the (off-screen) drawer bleeds a grey band down the right
          edge of every PDF page unless it's removed from print entirely. */}
      <div
        className={`print-hide fixed top-0 right-0 h-full w-full sm:w-[480px] max-w-full bg-white shadow-2xl z-50 flex flex-col
          transform transition-transform duration-300 ease-in-out
          ${activeId ? 'translate-x-0' : 'translate-x-full'}`}
        role="dialog"
        aria-modal="true"
        aria-label={title}
      >
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200 bg-slate-50 flex-shrink-0">
          <div className="flex items-center gap-2">
            <BookOpen className="w-4 h-4 text-blue-600" />
            <span className="text-xs font-semibold text-slate-500 uppercase tracking-wide">
              GenReady Docs
            </span>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-md hover:bg-slate-200 transition-colors text-slate-500"
            aria-label="Close help panel"
          >
            <X className="w-4 h-4" />
          </button>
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
              <div
                className="prose prose-sm prose-slate max-w-none
                  prose-headings:text-slate-900 prose-h2:text-base prose-h2:font-semibold prose-h2:mt-6 prose-h2:mb-2
                  prose-h3:text-sm prose-h3:font-semibold prose-h3:mt-4 prose-h3:mb-1
                  prose-p:text-slate-700 prose-p:leading-relaxed
                  prose-table:text-xs prose-th:px-3 prose-th:py-2 prose-td:px-3 prose-td:py-2
                  prose-table:border prose-table:border-slate-200 prose-th:bg-slate-50 prose-th:font-semibold prose-th:text-slate-600
                  prose-li:text-slate-700
                  [&_.tip]:bg-blue-50 [&_.tip]:border [&_.tip]:border-blue-200 [&_.tip]:rounded-lg [&_.tip]:p-4 [&_.tip]:mt-4
                  [&_.tip_h3]:text-blue-900 [&_.tip_h3]:mt-0 [&_.tip_p]:text-blue-800"
                dangerouslySetInnerHTML={{ __html: cmsArticle.content }}
              />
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
                <section>
                  <p className="font-medium text-slate-600 mb-3">{metricHelp!.description}</p>
                  {metricHelp!.details.includes('<') ? (
                    <div
                      className="prose prose-sm prose-slate max-w-none
                        prose-headings:text-slate-900 prose-h2:text-base prose-h2:font-semibold prose-h2:mt-6 prose-h2:mb-2
                        prose-h3:text-sm prose-h3:font-semibold prose-h3:mt-4 prose-h3:mb-1
                        prose-p:text-slate-700 prose-p:leading-relaxed
                        prose-table:text-xs prose-th:px-3 prose-th:py-2 prose-td:px-3 prose-td:py-2
                        prose-table:border prose-table:border-slate-200 prose-th:bg-slate-50 prose-th:font-semibold prose-th:text-slate-600
                        prose-li:text-slate-700
                        [&_.tip]:bg-blue-50 [&_.tip]:border [&_.tip]:border-blue-200 [&_.tip]:rounded-lg [&_.tip]:p-4 [&_.tip]:mt-4
                        [&_.tip_h3]:text-blue-900 [&_.tip_h3]:mt-0 [&_.tip_p]:text-blue-800"
                      dangerouslySetInnerHTML={{ __html: metricHelp!.details }}
                    />
                  ) : (
                    <p className="leading-relaxed">{metricHelp!.details}</p>
                  )}
                </section>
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
              href={`/help/${helpSlug}`}
              target="_blank"
              rel="noopener noreferrer"
              className="flex items-center gap-1.5 text-xs text-blue-600 hover:text-blue-800 font-medium"
            >
              <ExternalLink className="w-3 h-3" />
              Read full article →
            </a>
          ) : (
            <a
              href="/help"
              target="_blank"
              rel="noopener noreferrer"
              className="flex items-center gap-1.5 text-xs text-blue-600 hover:text-blue-800 font-medium"
            >
              <ExternalLink className="w-3 h-3" />
              View all help articles
            </a>
          )}
        </div>
      </div>
    </>
  );
}
