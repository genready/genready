import { useState } from "react";
import { Card, CardContent } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { CircularProgress } from "@/components/ui/circular-progress";
import { StatusBadge, MetricStatus } from "@/components/status-badge";
import { Home, ChevronDown, ChevronUp, HelpCircle } from "lucide-react";
import {
  contentMetrics,
  ContentScoreResult,
} from "@/lib/scoring";
import { parseStatistics, parseQuotes, getStatisticText, getQuoteText, getQuoteAuthor } from "@/lib/parsing";
import { useHelpPanel, type HelpArticleId } from "@/components/ui/help-panel";

// Maps each content metric name to the most relevant help article
const METRIC_HELP_ARTICLE: Record<string, HelpArticleId> = {
  'Word Count':  'word-count',
  'Statistics':  'quotes-and-stats',
  'Quotes':      'quotes-and-stats',
  'Author':      'author-signals',
  'Recency':     'content-recency',
};

interface ContentSectionProps {
  report: any;
  contentScoreData: ContentScoreResult;
}

interface MetricFeedback {
  status: "excellent" | "good" | "warning" | "critical";
  message: string;
  recommendation: string;
  impact: string;
}

const getMetricFeedback = (
  metricName: string,
  score: number,
  count: number | null,
  report: any,
  hiddenCount: number = 0,
): MetricFeedback | null => {
  const visibleCount = count ? count - hiddenCount : 0;
  const percentage = score * 10;

  if (metricName === "Word Count") {
    const wordCount =
      (report?.deterministicData as any)?.helpful_content_signals?.word_count ||
      0;
    if (wordCount === 0) {
      return {
        status: "critical",
        message: "No content detected on your page.",
        recommendation:
          "Add meaningful text content. AI search engines need text to understand your page.",
        impact: "Pages without content cannot be indexed by AI systems.",
      };
    } else if (wordCount < 300) {
      return {
        status: "warning",
        message: `Your page has ${wordCount} words, which is significantly below the recommended minimum of 600-1500 words.`,
        recommendation:
          "Expand your content to provide more comprehensive coverage of your topic.",
        impact: "Short content is less likely to be cited by AI search engines.",
      };
    } else if (wordCount < 600) {
      return {
        status: "warning",
        message: `Your page has ${wordCount} words. Consider expanding to 600-1500 words for optimal AI visibility.`,
        recommendation:
          "Add more detail, examples, or related topics to enrich your content.",
        impact: "Moderate content length may limit AI citation opportunities.",
      };
    } else if (wordCount <= 1500) {
      return {
        status: "excellent",
        message: `Your page has ${wordCount} words, which is ideal for AI search engines.`,
        recommendation:
          "Great content length! Focus on quality and depth.",
        impact: "Optimal word count for maximum AI visibility.",
      };
    } else if (wordCount <= 3000) {
      return {
        status: "good",
        message: `Your page has ${wordCount} words, which is comprehensive.`,
        recommendation:
          "Ensure content stays focused and well-organized.",
        impact: "Long-form content can rank well for complex topics.",
      };
    } else {
      return {
        status: "good",
        message: `Your page has ${wordCount} words, which is very long.`,
        recommendation:
          "Consider breaking into multiple pages or adding better navigation.",
        impact: "Very long content may benefit from better structure.",
      };
    }
  } else if (metricName === "Statistics") {
    if (hiddenCount > 0 && visibleCount === 0) {
      return {
        status: "warning",
        message: `We found ${hiddenCount} statistic${hiddenCount > 1 ? "s" : ""} on your page, but AI crawlers can't see any of them. They're located in sidebars, widgets, or JavaScript-loaded sections that AI skips when reading your page.`,
        recommendation: "",
        impact: "",
      };
    } else if (hiddenCount > 0) {
      const totalCount = visibleCount + hiddenCount;
      return {
        status: "warning",
        message: `We found ${totalCount} statistic${totalCount > 1 ? "s" : ""}: ${visibleCount} visible to AI, ${hiddenCount} hidden. Hidden items are in sidebars, widgets, or JavaScript-loaded sections that AI skips.`,
        recommendation: "",
        impact: "",
      };
    } else if (count === 0) {
      return {
        status: "warning",
        message: "We found 0 statistics on your page.",
        recommendation: "Add data points, percentages, or metrics to strengthen your content.",
        impact: "Statistics boost credibility and help AI cite your content.",
      };
    } else if (count && count === 1) {
      return {
        status: "good",
        message: `We found 1 statistic, and it's visible to AI.`,
        recommendation: "Consider adding 1-2 more statistics for stronger credibility.",
        impact: "Statistics help AI systems trust and cite your content.",
      };
    } else if (count && count <= 3) {
      return {
        status: "good",
        message: `We found ${count} statistics, all visible to AI.`,
        recommendation: "Good statistical coverage for AI credibility.",
        impact: "Your statistics strengthen AI trust signals.",
      };
    } else if (count && count > 3) {
      return {
        status: "excellent",
        message: `We found ${count} statistics, all visible to AI.`,
        recommendation: "Excellent data-driven content.",
        impact: "Strong statistical backing maximizes AI citations.",
      };
    }
  } else if (metricName === "Quotes") {
    if (hiddenCount > 0 && visibleCount === 0) {
      return {
        status: "warning",
        message: `We found ${hiddenCount} quote${hiddenCount > 1 ? "s" : ""} on your page, but AI crawlers can't see any of them. They're located in sidebars, testimonial widgets, or JavaScript-loaded sections that AI skips when reading your page.`,
        recommendation: "",
        impact: "",
      };
    } else if (hiddenCount > 0) {
      const totalCount = visibleCount + hiddenCount;
      return {
        status: "warning",
        message: `We found ${totalCount} quote${totalCount > 1 ? "s" : ""}: ${visibleCount} visible to AI, ${hiddenCount} hidden. Hidden items are in sidebars, widgets, or JavaScript-loaded sections that AI skips.`,
        recommendation: "",
        impact: "",
      };
    } else if (count === 0) {
      return {
        status: "warning",
        message: "We found 0 quotes on your page.",
        recommendation: "Add expert quotes using <blockquote> tags in your main content area.",
        impact: "Quotes add authority signals that help AI trust your content.",
      };
    } else if (count && count <= 3) {
      return {
        status: "good",
        message: `We found ${count} quote${count > 1 ? "s" : ""}, all visible to AI.`,
        recommendation: "Good use of quotes for authority.",
        impact: "Your quotes strengthen AI trust signals.",
      };
    } else if (count && count > 3) {
      return {
        status: "good",
        message: `We found ${count} quotes, all visible to AI.`,
        recommendation: "Ensure quotes are from authoritative sources.",
        impact: "Multiple quotes provide strong authority signals.",
      };
    }
  } else if (metricName === "Author") {
    const hasAuthor =
      report.contentAuthor && report.contentAuthor.trim().length > 0;
    if (!hasAuthor) {
      return {
        status: "critical",
        message: "No author information found on your page.",
        recommendation:
          "Add author name, bio, and credentials. AI systems strongly favor content with clear authorship.",
        impact: "Missing authorship significantly reduces trust signals for AI.",
      };
    } else if (percentage < 70) {
      return {
        status: "warning",
        message: `Author found: ${report.contentAuthor}.`,
        recommendation:
          "Enhance author credibility by adding bio, expertise details, and social/professional links.",
        impact: "Basic author information provides minimal trust signals.",
      };
    } else {
      return {
        status: "good",
        message: `Author: ${report.contentAuthor}.`,
        recommendation:
          "Strong author presence with credentials. This builds trust with AI systems.",
        impact:
          "Existing author information maximizes AI search engine trust signals.",
      };
    }
  } else if (metricName === "Recency") {
    const publishedDate = report?.contentPublishedDate;
    const lastUpdatedDate = report?.contentLastUpdatedDate;
    const mostRecentDate = lastUpdatedDate || publishedDate;

    if (!mostRecentDate) {
      return {
        status: "critical",
        message: "No publication or update date found on your page.",
        recommendation:
          "Add publication and last updated dates. AI systems prioritize timestamped content.",
        impact: "Missing dates prevent freshness evaluation by AI.",
      };
    } else {
      const daysDiff = Math.floor(
        (new Date().getTime() - new Date(mostRecentDate).getTime()) /
          (1000 * 60 * 60 * 24),
      );
      const formattedDate = new Date(mostRecentDate).toLocaleDateString(
        "en-US",
        {
          year: "numeric",
          month: "long",
          day: "numeric",
        },
      );

      const label = lastUpdatedDate ? "Last Updated:" : "Last Created:";
      const action = lastUpdatedDate ? "updated" : "created";

      if (daysDiff <= 30) {
        return {
          status: "excellent",
          message: `${label} ${formattedDate} (${action} ${daysDiff} days ago).`,
          recommendation:
            "Excellent freshness! Continue regular updates to maintain this status.",
          impact: "Fresh content gets highest priority in AI search results.",
        };
      } else if (daysDiff <= 90) {
        return {
          status: "excellent",
          message: `${label} ${formattedDate} (${action} ${daysDiff} days ago).`,
          recommendation:
            "Good content freshness. Regular updates will help maintain AI visibility.",
          impact: "Recent content performs well in AI search results.",
        };
      } else if (daysDiff <= 180) {
        return {
          status: "good",
          message: `${label} ${formattedDate} (${action} ${daysDiff} days ago).`,
          recommendation:
            "Content is still relevant. Consider updating if new information is available.",
          impact: "Fairly recent content maintains good AI visibility.",
        };
      } else if (daysDiff <= 365) {
        return {
          status: "good",
          message: `${label} ${formattedDate} (${action} ${daysDiff} days ago).`,
          recommendation:
            "Content is approaching one year old. Update soon to maintain relevance.",
          impact: "Slightly aged content may start losing AI search priority.",
        };
      } else if (daysDiff <= 730) {
        return {
          status: "warning",
          message: `${label} ${formattedDate} (${action} ${daysDiff} days ago).`,
          recommendation:
            "Content needs updating. Add current information to improve AI relevance.",
          impact: "Aging content is deprioritized by AI systems.",
        };
      } else {
        return {
          status: "critical",
          message: `${label} ${formattedDate} (${action} ${daysDiff} days ago).`,
          recommendation:
            "Content is severely outdated. Major update needed for AI consideration.",
          impact: "Outdated content rarely appears in AI results.",
        };
      }
    }
  }

  return null;
};

export function ContentSection({ report, contentScoreData }: ContentSectionProps) {
  const [expandedQuotes, setExpandedQuotes] = useState(false);
  const [expandedStats, setExpandedStats] = useState(false);
  const [statsCollapsed, setStatsCollapsed] = useState(true);
  const [quotesCollapsed, setQuotesCollapsed] = useState(true);
  const { openHelp } = useHelpPanel();
  
  return (
    <Card id="content-section" className="mb-10 border-0 shadow-lg shadow-slate-200/50 rounded-2xl overflow-hidden scroll-mt-20">
      <CardContent className="p-6 sm:p-8 md:p-10 bg-white">
        <div className="space-y-3 mb-4">
          <div className="flex items-center gap-3">
            <CircularProgress
              value={contentScoreData.overall * 10}
              label=""
              color={
                contentScoreData.overall * 10 >= 90
                  ? "emerald"
                  : contentScoreData.overall * 10 >= 50
                    ? "amber"
                    : "red"
              }
              size="sm"
            />
            <h3 className="text-lg sm:text-xl font-semibold text-slate-900">
              Content Analysis
            </h3>
          </div>
          {contentScoreData.isHomepageOptimized && (
            <div className="flex items-center gap-1.5 px-2 py-1 bg-blue-50 text-blue-700 rounded-md w-fit">
              <Home className="w-3.5 h-3.5" />
              <span className="text-xs font-medium">Homepage Optimized</span>
            </div>
          )}
        </div>
        <p className="text-xs sm:text-sm text-slate-600 mb-4 sm:mb-6">
          How AI search engines understand your web page content
        </p>

        {report?.aiPromptResults &&
          (report.aiPromptResults as any).page_description?.result && (
            <div className="bg-gradient-to-r from-blue-50 to-violet-50 border border-blue-100 rounded-xl p-5 mb-6 sm:mb-8">
              <p
                className="text-sm font-semibold text-slate-800 mb-1.5"
                data-testid="text-page-description-label"
              >
                How AI understands your page
              </p>
              <p
                className="text-slate-700 text-sm sm:text-base leading-relaxed"
                data-testid="text-page-description"
              >
                {(report.aiPromptResults as any).page_description.result}
              </p>
            </div>
          )}

        <div className="space-y-3 sm:space-y-4">
          {contentMetrics
            .filter((metric) => {
              const score = contentScoreData.breakdown[metric.name] || 0;
              const isExcluded = score === -1;
              return !isExcluded;
            })
            .map((metric) => {
              const score = contentScoreData.breakdown[metric.name] || 0;
              const isExcluded = score === -1;
              const percentage = isExcluded ? 0 : score * 10;

              let count: number | null = null;
              let statisticsList: any[] = [];
              let quotesList: any[] = [];
              let rawCount: number | null = null;
              let missedCount: number | null = null;

              if (metric.name === "Statistics") {
                const statsObj = (report?.aiPromptResults as any)?.stats;
                const allItemsData = statsObj?.allItems;
                if (allItemsData) {
                  statisticsList = parseStatistics(allItemsData);
                } else {
                  statisticsList = parseStatistics(statsObj?.result);
                }
                const bd = statsObj?.visibilityBreakdown;
                count = bd?.full ?? statsObj?.cleanedCount ?? statisticsList.filter((s: any) => s.visibleToAI === 'full' || s.visibleToAI === true).length;
                rawCount = statsObj?.rawCount ?? null;
                missedCount = statsObj?.missedCount ?? null;
              } else if (metric.name === "Quotes") {
                const quotesObj = (report?.aiPromptResults as any)?.quotes;
                const allItemsData = quotesObj?.allItems;
                if (allItemsData) {
                  quotesList = parseQuotes(allItemsData);
                } else {
                  quotesList = parseQuotes(quotesObj?.result);
                }
                const bd = quotesObj?.visibilityBreakdown;
                count = bd?.full ?? quotesObj?.cleanedCount ?? quotesList.filter((q: any) => q.visibleToAI === 'full' || q.visibleToAI === true).length;
                rawCount = quotesObj?.rawCount ?? null;
                missedCount = quotesObj?.missedCount ?? null;
              }

              // Three-tier visibility counts
              const lowCount = metric.name === "Statistics"
                ? statisticsList.filter((s: any) => s.visibleToAI === 'low').length
                : metric.name === "Quotes"
                ? quotesList.filter((q: any) => q.visibleToAI === 'low').length
                : 0;
              const invisibleCount = metric.name === "Statistics"
                ? statisticsList.filter((s: any) => s.visibleToAI === 'invisible').length
                : metric.name === "Quotes"
                ? quotesList.filter((q: any) => q.visibleToAI === 'invisible').length
                : 0;
              // Legacy support: items with visibleToAI === false map to "low"
              const hiddenCount = lowCount + invisibleCount
                + (metric.name === "Statistics"
                  ? statisticsList.filter((s: any) => s.visibleToAI === false).length
                  : metric.name === "Quotes"
                  ? quotesList.filter((q: any) => q.visibleToAI === false).length
                  : 0);

              const feedback = isExcluded
                ? null
                : getMetricFeedback(metric.name, score, count, report, hiddenCount);

              return (
                <Card key={metric.name} className="overflow-hidden border border-slate-100 rounded-xl shadow-sm hover:shadow-md transition-shadow duration-300">
                  <CardContent className="p-0">
                    <div
                      className={`flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 sm:gap-0 p-4 sm:p-5 ${isExcluded ? "bg-slate-50" : "bg-white"}`}
                      data-testid={`row-metric-${metric.name.toLowerCase().replace(/\s+/g, "-")}`}
                    >
                      <div className="flex items-center gap-2 sm:gap-3">
                        <h4
                          className={`text-sm sm:text-base font-medium ${isExcluded ? "text-slate-500" : "text-slate-900"}`}
                        >
                          {metric.name}
                        </h4>
                        <StatusBadge
                          status={
                            isExcluded
                              ? "excluded"
                              : (feedback?.status as MetricStatus) || "warning"
                          }
                          data-testid={`badge-metric-${metric.name.toLowerCase().replace(/\s+/g, "-")}`}
                        />
                      </div>

                      <div className="flex items-center gap-2 sm:gap-3">
                        {isExcluded ? (
                          <span className="text-xs sm:text-sm text-slate-400">
                            Not applicable for homepage analysis
                          </span>
                        ) : (
                          <>
                            <Progress
                              value={percentage}
                              className="w-24 sm:w-32 h-2"
                              data-testid={`progress-metric-${metric.name.toLowerCase().replace(/\s+/g, "-")}`}
                            />
                            <span
                              className="text-sm sm:text-base font-semibold text-slate-900 min-w-[3rem] sm:min-w-[3.5rem] text-right"
                              data-testid={`text-score-${metric.name.toLowerCase().replace(/\s+/g, "-")}`}
                            >
                              {score.toFixed(1)}/10
                            </span>
                            {METRIC_HELP_ARTICLE[metric.name] && (
                              <button
                                onClick={() => openHelp(METRIC_HELP_ARTICLE[metric.name])}
                                className="flex-shrink-0 text-slate-300 hover:text-blue-500 transition-colors"
                                aria-label={`Learn more about ${metric.name}`}
                                title={`What is the ${metric.name} score?`}
                              >
                                <HelpCircle className="w-4 h-4" />
                              </button>
                            )}
                          </>
                        )}
                      </div>
                    </div>

                    {isExcluded ? (
                      <div className="px-3 sm:px-4 pb-3 sm:pb-4 pt-2 sm:pt-3 bg-white border-t border-slate-100">
                        <p className="text-xs sm:text-sm text-slate-500">
                          {metric.name === "Author"
                            ? "Author information is not evaluated for homepages as they typically represent organizations rather than individual authors."
                            : "Content recency is not evaluated for homepages as they serve as permanent landing pages that don't require frequent updates."}
                        </p>
                      </div>
                    ) : (
                      feedback && (
                        <div className="px-3 sm:px-4 pb-3 sm:pb-4 pt-2 sm:pt-3 bg-white border-t border-slate-100">
                          <div className="space-y-2 sm:space-y-3">
                            <div>
                              <p className="text-xs sm:text-sm text-slate-700">
                                {feedback.message} {feedback.impact}
                                {hiddenCount > 0 && (
                                  <button
                                    onClick={() => openHelp(
                                      invisibleCount > 0 ? 'javascript-rendering' : 'quotes-and-stats'
                                    )}
                                    className="ml-1 text-blue-600 hover:text-blue-800 underline text-xs sm:text-sm"
                                  >
                                    Learn more
                                  </button>
                                )}
                                {hiddenCount === 0 && (metric.name === 'Quotes' || metric.name === 'Statistics') && (
                                  <button
                                    onClick={() => openHelp('quotes-and-stats')}
                                    className="ml-1 text-blue-500 hover:text-blue-700 text-xs"
                                  >
                                    Why this matters
                                  </button>
                                )}
                              </p>
                            </div>

                            {metric.name === "Statistics" &&
                              statisticsList.length > 0 && (() => {
                                // Sort: full → low → invisible
                                const tierOrder = (v: any) => v === 'invisible' ? 3 : v === 'low' ? 2 : v === false ? 2 : 1;
                                const sortedStats = [...statisticsList].sort((a, b) => tierOrder(a.visibleToAI) - tierOrder(b.visibleToAI));
                                const fullCount = sortedStats.filter(s => s.visibleToAI === 'full' || s.visibleToAI === true).length;
                                const lowCnt    = sortedStats.filter(s => s.visibleToAI === 'low' || s.visibleToAI === false).length;
                                const invCnt    = sortedStats.filter(s => s.visibleToAI === 'invisible').length;
                                const displayLimit = expandedStats ? sortedStats.length : 8;
                                const hasMore = sortedStats.length > 8;
                                return (
                                <div className="mt-3 pt-3 border-t border-slate-200">
                                  <button 
                                    onClick={() => setStatsCollapsed(!statsCollapsed)}
                                    className="w-full flex items-center justify-between mb-2 hover:bg-slate-50 rounded p-1 -m-1 transition-colors"
                                  >
                                    <p className="text-sm font-medium text-slate-700 flex items-center flex-wrap gap-x-1">
                                      Found {sortedStats.length} Statistics: {fullCount} visible
                                      {lowCnt > 0 && <span className="text-amber-600">, {lowCnt} outside main content</span>}
                                      {invCnt > 0 && <span className="text-red-600">, {invCnt} invisible to AI</span>}
                                      {(lowCnt > 0 || invCnt > 0) && (
                                        <button
                                          onClick={(e) => { e.stopPropagation(); openHelp(invCnt > 0 ? 'javascript-rendering' : 'content-visibility'); }}
                                          className="text-xs text-blue-500 hover:text-blue-700 underline font-normal"
                                        >
                                          Why?
                                        </button>
                                      )}
                                    </p>
                                    {statsCollapsed ? (
                                      <ChevronDown className="w-4 h-4 text-slate-500 flex-shrink-0" />
                                    ) : (
                                      <ChevronUp className="w-4 h-4 text-slate-500 flex-shrink-0" />
                                    )}
                                  </button>
                                  {!statsCollapsed && (
                                  <ul className="space-y-1 list-disc list-inside">
                                    {sortedStats.slice(0, displayLimit).map((stat, idx) => {
                                      const statText = getStatisticText(stat);
                                      const contextText = stat.context || "";
                                      const tier = stat.visibleToAI;
                                      return (
                                        <li key={idx} className="text-sm text-slate-700">
                                          <span>{contextText || statText}</span>
                                          {(tier === 'low' || tier === false) && (
                                            <span className="ml-2 text-xs font-medium text-amber-700 bg-amber-50 border border-amber-200 px-1.5 py-0.5 rounded">
                                              Outside main content
                                            </span>
                                          )}
                                          {tier === 'invisible' && (
                                            <span className="ml-2 text-xs font-medium text-red-700 bg-red-50 border border-red-200 px-1.5 py-0.5 rounded">
                                              Invisible to AI
                                            </span>
                                          )}
                                        </li>
                                      );
                                    })}
                                    {hasMore && (
                                      <li>
                                        <button 
                                          onClick={() => setExpandedStats(!expandedStats)}
                                          className="text-sm text-blue-600 hover:text-blue-800 flex items-center gap-1 mt-1"
                                        >
                                          {expandedStats ? (
                                            <><ChevronUp className="w-4 h-4" />Show less</>
                                          ) : (
                                            <><ChevronDown className="w-4 h-4" />Show all {sortedStats.length} statistics</>
                                          )}
                                        </button>
                                      </li>
                                    )}
                                  </ul>
                                  )}
                                </div>
                              );
                              })()}

                            {metric.name === "Quotes" && quotesList.length > 0 && (() => {
                              const tierOrder = (v: any) => v === 'invisible' ? 3 : v === 'low' ? 2 : v === false ? 2 : 1;
                              const sortedQuotes = [...quotesList].sort((a, b) => tierOrder(a.visibleToAI) - tierOrder(b.visibleToAI));
                              const fullCnt = sortedQuotes.filter(q => q.visibleToAI === 'full' || q.visibleToAI === true).length;
                              const lowCnt  = sortedQuotes.filter(q => q.visibleToAI === 'low' || q.visibleToAI === false).length;
                              const invCnt  = sortedQuotes.filter(q => q.visibleToAI === 'invisible').length;
                              const displayLimit = expandedQuotes ? sortedQuotes.length : 5;
                              const hasMore = sortedQuotes.length > 5;
                              return (
                              <div className="mt-3 pt-3 border-t border-slate-200">
                                <button 
                                  onClick={() => setQuotesCollapsed(!quotesCollapsed)}
                                  className="w-full flex items-center justify-between mb-2 hover:bg-slate-50 rounded p-1 -m-1 transition-colors"
                                >
                                  <p className="text-sm font-medium text-slate-700 flex items-center flex-wrap gap-x-1">
                                    Found {sortedQuotes.length} Quotes: {fullCnt} visible
                                    {lowCnt > 0 && <span className="text-amber-600">, {lowCnt} outside main content</span>}
                                    {invCnt > 0 && <span className="text-red-600">, {invCnt} invisible to AI</span>}
                                    {(lowCnt > 0 || invCnt > 0) && (
                                      <button
                                        onClick={(e) => { e.stopPropagation(); openHelp(invCnt > 0 ? 'javascript-rendering' : 'quotes-and-stats'); }}
                                        className="text-xs text-blue-500 hover:text-blue-700 underline font-normal"
                                      >
                                        Why?
                                      </button>
                                    )}
                                  </p>
                                  {quotesCollapsed ? (
                                    <ChevronDown className="w-4 h-4 text-slate-500 flex-shrink-0" />
                                  ) : (
                                    <ChevronUp className="w-4 h-4 text-slate-500 flex-shrink-0" />
                                  )}
                                </button>
                                {!quotesCollapsed && (
                                <ul className="space-y-1 list-disc list-inside">
                                  {sortedQuotes.slice(0, displayLimit).map((quote, idx) => {
                                    const quoteText = getQuoteText(quote);
                                    const author = getQuoteAuthor(quote);
                                    const tier = quote.visibleToAI;
                                    return quoteText ? (
                                      <li key={idx} className="text-sm text-slate-700">
                                        <span className="italic">
                                          "{quoteText.substring(0, 100)}{quoteText.length > 100 ? "..." : ""}"
                                        </span>
                                        {author && (
                                          <span className="text-slate-500 ml-1">— {author}</span>
                                        )}
                                        {(tier === 'low' || tier === false) && (
                                          <span className="ml-2 not-italic text-xs font-medium text-amber-700 bg-amber-50 border border-amber-200 px-1.5 py-0.5 rounded">
                                            Outside main content
                                          </span>
                                        )}
                                        {tier === 'invisible' && (
                                          <span className="ml-2 not-italic text-xs font-medium text-red-700 bg-red-50 border border-red-200 px-1.5 py-0.5 rounded">
                                            Invisible to AI
                                          </span>
                                        )}
                                      </li>
                                    ) : null;
                                  })}
                                  {hasMore && (
                                    <li>
                                      <button 
                                        onClick={() => setExpandedQuotes(!expandedQuotes)}
                                        className="text-sm text-blue-600 hover:text-blue-800 flex items-center gap-1 mt-1"
                                      >
                                        {expandedQuotes ? (
                                          <>
                                            <ChevronUp className="w-4 h-4" />
                                            Show less
                                          </>
                                        ) : (
                                          <>
                                            <ChevronDown className="w-4 h-4" />
                                            Show all {sortedQuotes.length} quotes
                                          </>
                                        )}
                                      </button>
                                    </li>
                                  )}
                                </ul>
                                )}
                              </div>
                              );
                            })()}
                          </div>
                        </div>
                      )
                    )}
                  </CardContent>
                </Card>
              );
            })}
        </div>
      </CardContent>
    </Card>
  );
}
