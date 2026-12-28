import { useState } from 'react';
import {
  AlertTriangle,
  XCircle,
  Info,
  ChevronDown,
  ChevronUp,
  Monitor,
  EyeOff,
  TrendingDown,
  Code,
  Server,
  Zap,
  Search,
  HelpCircle,
} from 'lucide-react';
import { cloudPage } from '@shared/selfHostPages';

const JS_GUIDE =
  '/blog/how-to-fix-javascript-rendering-for-ai-crawlers-ssr-ssg-and-pre-rendering-guide';
const JS_HELP = '/help/fixing-javascript-rendering-for-ai-visibility';

interface JsVisibilityGapData {
  staticWordCount: number;
  renderedWordCount: number | null;
  missingPercent: number | null;
  severity: 'low' | 'medium' | 'critical' | 'unknown';
  staticSnippet?: string;
  renderedWithBrowser: boolean;
  browserRenderError?: string;
  playwrightDisabled?: boolean;
  detectedFramework?: string | null;
  rawStaticWordCount?: number;
  rawRenderedWordCount?: number;
  pageType?: string | null;
  /** The page replaces its content with JavaScript: crawlers read `hiddenWords` that visitors never see. */
  contentReplaced?: { rawWords: number; hiddenWords: number } | null;
}

function CriticalBanner({
  gap,
  onOpenDetails,
}: {
  gap: JsVisibilityGapData;
  onOpenDetails: () => void;
}) {
  const missingPercent = gap.missingPercent ?? 0;

  return (
    <div className="rounded-xl border border-red-200 overflow-hidden shadow-sm">
      <div className="h-1.5 bg-red-500" />
      <div className="flex flex-wrap items-center gap-x-3 px-5 py-2 bg-red-50 sm:flex-nowrap">
        <XCircle className="h-5 w-5 text-red-600 shrink-0" />
        {gap.contentReplaced ? (
          <p className="text-sm text-slate-900 flex-1">
            <strong>AI crawlers see different content than your visitors.</strong> Your page
            replaces its content with JavaScript: a bot that reads only the raw HTML gets{' '}
            {gap.contentReplaced.hiddenWords.toLocaleString()} words that visitors never see, and
            miss <strong>{missingPercent}%</strong> of what visitors see.
          </p>
        ) : (
          <p className="text-sm text-slate-900 flex-1">
            <strong>{missingPercent}%</strong> of your content is missing from the raw HTML. In
            tests, most AI crawlers read only the raw HTML.
          </p>
        )}
        <button
          type="button"
          onClick={onOpenDetails}
          className="flex min-h-11 items-center gap-1.5 text-sm font-medium text-red-700 hover:text-red-900 hover:underline transition-colors whitespace-nowrap"
        >
          <HelpCircle className="h-3.5 w-3.5" />
          Learn more
        </button>
      </div>
    </div>
  );
}

function GapCard({ gap }: { gap: JsVisibilityGapData }) {
  const [showCrawlerInfo, setShowCrawlerInfo] = useState(false);
  const missingPercent = gap.missingPercent ?? 0;
  const isCritical = missingPercent >= 30;
  const visiblePercent = 100 - missingPercent;

  const sev = isCritical
    ? {
        ribbon: 'bg-red-500',
        border: 'border-red-200',
        bg: 'bg-red-50',
        icon: 'text-red-600',
        badgeBg: 'bg-red-100 text-red-700 border-red-200',
        barColor: 'bg-red-500',
        barTrack: 'bg-red-100',
      }
    : {
        ribbon: 'bg-amber-500',
        border: 'border-amber-200',
        bg: 'bg-amber-50',
        icon: 'text-amber-600',
        badgeBg: 'bg-amber-100 text-amber-700 border-amber-200',
        barColor: 'bg-amber-500',
        barTrack: 'bg-amber-100',
      };

  return (
    <div className={`rounded-xl border ${sev.border} overflow-hidden shadow-sm`}>
      <div className={`h-1.5 ${sev.ribbon}`} />

      {/* Header */}
      <div className={`flex items-start gap-3 px-5 py-4 ${sev.bg}`}>
        {isCritical ? (
          <XCircle className={`mt-0.5 h-5 w-5 shrink-0 ${sev.icon}`} />
        ) : (
          <AlertTriangle className={`mt-0.5 h-5 w-5 shrink-0 ${sev.icon}`} />
        )}
        <div className="flex-1 min-w-0">
          <div className="flex flex-wrap items-center gap-2 mb-2">
            <span className="font-semibold text-slate-900">AI Crawler Compatibility</span>
            <span
              className={`inline-flex items-center gap-1 text-xs font-semibold px-2 py-0.5 rounded-full border ${sev.badgeBg}`}
            >
              {isCritical ? 'Critical Gap' : 'Partial Gap'}
            </span>
          </div>

          <p className="text-sm text-slate-700">
            {isCritical ? (
              <>
                <strong>{missingPercent}%</strong> of your content appears only after JavaScript
                runs. In tests, GPTBot and ClaudeBot do not run it.
              </>
            ) : (
              <>
                Some of your content requires JavaScript to load. Fast AI crawlers like GPTBot and
                ClaudeBot may miss <strong>{missingPercent}%</strong> of your content.
              </>
            )}
          </p>

          {/* Concrete word count examples */}
          {gap.renderedWordCount != null && (
            <div className="mt-3 text-sm text-slate-700 space-y-1">
              <p>
                Fast Crawlers (GPTBot, ClaudeBot) see{' '}
                <strong>{gap.staticWordCount.toLocaleString()} words</strong> of your content.
              </p>
              <p>
                Deep Crawlers (Googlebot) see{' '}
                <strong>{gap.renderedWordCount.toLocaleString()} words</strong> of your content.
              </p>
              <p className="font-semibold">
                {missingPercent}% of your content is missing from the raw HTML.
              </p>
            </div>
          )}
        </div>
      </div>

      {/* Gap visualization - only for critical */}
      {isCritical && gap.renderedWordCount != null && (
        <div className="border-t border-slate-200 bg-white px-5 py-5">
          <p className="text-xs font-semibold text-slate-500 uppercase tracking-wide mb-3">
            Content Visibility
          </p>

          {/* Full content bar (what browsers see) */}
          <div className="mb-2">
            <div className="flex items-center justify-between mb-1">
              <span className="flex items-center gap-1.5 text-xs font-medium text-emerald-700">
                <Monitor className="w-3.5 h-3.5" /> Browser view
              </span>
              <span className="text-xs font-bold text-emerald-700">
                {gap.renderedWordCount.toLocaleString()} words
              </span>
            </div>
            <div className="h-6 rounded-md bg-emerald-100 overflow-hidden relative">
              <div className="h-full bg-emerald-500 rounded-md" style={{ width: '100%' }} />
              <span className="absolute inset-0 flex items-center justify-center text-xs font-bold text-white">
                100%
              </span>
            </div>
          </div>

          {/* AI bot bar */}
          <div>
            <div className="flex items-center justify-between mb-1">
              <span className="flex items-center gap-1.5 text-xs font-medium text-red-700">
                <EyeOff className="w-3.5 h-3.5" /> AI bot view (Fast Crawlers)
              </span>
              <span className="text-xs font-bold text-red-700">
                {gap.staticWordCount.toLocaleString()} words
              </span>
            </div>
            <div className="h-6 rounded-md bg-red-100 overflow-hidden relative">
              <div
                className="h-full bg-red-500 rounded-md transition-all duration-700"
                style={{ width: `${visiblePercent}%` }}
              />
              <div
                className="absolute top-0 right-0 h-full flex items-center justify-center"
                style={{
                  width: `${missingPercent}%`,
                  backgroundImage:
                    'repeating-linear-gradient(135deg, transparent, transparent 3px, rgba(239,68,68,0.15) 3px, rgba(239,68,68,0.15) 6px)',
                }}
              >
                {missingPercent >= 20 && (
                  <span className="text-xs font-bold text-red-400">{missingPercent}% missing</span>
                )}
              </div>
              <span className="absolute left-2 inset-y-0 flex items-center text-xs font-bold text-white">
                {visiblePercent}%
              </span>
            </div>
          </div>

          {/* Data loss callout */}
          <div
            className={`mt-3 rounded-lg border px-4 py-3 flex items-center gap-3 ${sev.border} ${sev.bg}`}
          >
            <TrendingDown className={`h-5 w-5 flex-shrink-0 ${sev.icon}`} />
            <div>
              <span className="font-bold text-slate-900 text-base">
                {missingPercent}% of your content is missing from the raw HTML
              </span>
              <p className="text-sm text-slate-600 mt-0.5">
                The raw HTML has <strong>{gap.staticWordCount.toLocaleString()}</strong> of your{' '}
                <strong>{gap.renderedWordCount.toLocaleString()}</strong> words.
              </p>
            </div>
          </div>
        </div>
      )}

      {/* Crawler types explainer - expandable */}
      <div className="border-t border-slate-200 bg-white">
        <button
          onClick={() => setShowCrawlerInfo(!showCrawlerInfo)}
          className="w-full flex items-center gap-2 px-5 py-3 text-left text-sm font-medium text-slate-700 hover:bg-slate-50 transition-colors"
        >
          <Info className="h-4 w-4 text-slate-400 shrink-0" />
          <span>What are Fast Crawlers vs Deep Crawlers?</span>
          {showCrawlerInfo ? (
            <ChevronUp className="h-4 w-4 text-slate-400 ml-auto shrink-0" />
          ) : (
            <ChevronDown className="h-4 w-4 text-slate-400 ml-auto shrink-0" />
          )}
        </button>

        {showCrawlerInfo && (
          <div className="px-5 pb-4 space-y-3">
            <div className="rounded-lg border border-blue-100 bg-blue-50 p-4">
              <div className="flex items-center gap-2 mb-2">
                <Zap className="h-4 w-4 text-blue-600" />
                <span className="text-sm font-semibold text-blue-900">Fast Crawlers</span>
                <span className="text-xs text-blue-600">GPTBot, ClaudeBot, PerplexityBot</span>
              </div>
              <p className="text-sm text-blue-800">
                Read the raw HTML. In tests, they run no JavaScript.
              </p>
            </div>
            <div className="rounded-lg border border-slate-100 bg-slate-50 p-4">
              <div className="flex items-center gap-2 mb-2">
                <Search className="h-4 w-4 text-slate-600" />
                <span className="text-sm font-semibold text-slate-900">Deep Crawlers</span>
                <span className="text-xs text-slate-600">Googlebot, Bingbot</span>
              </div>
              <p className="text-sm text-slate-800">Can run JavaScript, like a browser.</p>
            </div>
            <p className="text-sm text-slate-600 bg-slate-50 rounded-lg px-4 py-3 border border-slate-200">
              Your content is currently only fully accessible to deep crawlers. Fast crawlers miss{' '}
              <strong>{missingPercent}%</strong> of your page.
            </p>
          </div>
        )}
      </div>

      {/* Recommendations */}
      <div className="border-t border-slate-200 bg-slate-50 px-5 py-4">
        <p className="text-xs font-semibold text-slate-500 uppercase tracking-wide mb-2">
          Recommendations
        </p>
        <ul className="space-y-1.5">
          <li className="flex items-start gap-2 text-sm text-slate-700">
            <Server className="h-4 w-4 text-slate-400 mt-0.5 shrink-0" />
            Enable server-side rendering (SSR) for your framework
          </li>
          <li className="flex items-start gap-2 text-sm text-slate-700">
            <Code className="h-4 w-4 text-slate-400 mt-0.5 shrink-0" />
            Pre-render critical content for bot user agents
          </li>
          <li className="flex items-start gap-2 text-sm text-slate-700">
            <Monitor className="h-4 w-4 text-slate-400 mt-0.5 shrink-0" />
            Add a sitemap with pre-rendered URLs
          </li>
        </ul>
        {isCritical && (
          <div className="mt-3 pt-3 border-t border-slate-200">
            <p className="text-xs font-semibold text-slate-500 uppercase tracking-wide mb-2">
              Learn how to fix this
            </p>
            <div className="space-y-1.5">
              <a
                href={cloudPage(JS_GUIDE)}
                className="flex items-center gap-2 text-sm text-blue-600 hover:text-blue-800 hover:underline font-medium transition-colors"
              >
                <Code className="h-3.5 w-3.5 shrink-0" />
                Practical SSR &amp; Prerendering Guide →
              </a>
              <a
                href={cloudPage(JS_HELP)}
                className="flex items-center gap-2 text-sm text-blue-600 hover:text-blue-800 hover:underline font-medium transition-colors"
              >
                <Info className="h-3.5 w-3.5 shrink-0" />
                Quick overview: Fixing JS rendering for AI →
              </a>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

interface JsGapProps {
  /** Null when the page is not made with JavaScript. */
  gap: JsVisibilityGapData | null | undefined;
  isJavascriptRendered: boolean;
}

/** The part of the text that needs JavaScript, in percent. 0 when it is unknown. */
const missingOf = ({ gap, isJavascriptRendered }: JsGapProps): number =>
  isJavascriptRendered ? (gap?.missingPercent ?? 0) : 0;

/** For the top of a report, when 30% or more is missing. The button opens the details. */
export function JsGapWarning({
  onOpenDetails,
  ...props
}: JsGapProps & { onOpenDetails: () => void }) {
  if (!props.gap || missingOf(props) < 30) return null;
  return <CriticalBanner gap={props.gap} onOpenDetails={onOpenDetails} />;
}

/** The details, from 10%. A smaller gap is only a row in the crawlability analysis. */
export function JsGapDetails(props: JsGapProps) {
  if (!props.gap || missingOf(props) < 10) return null;
  return <GapCard gap={props.gap} />;
}
