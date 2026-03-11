import { useState } from "react";
import {
  CheckCircle2,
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
} from "lucide-react";

interface JsVisibilityGapData {
  staticWordCount: number;
  renderedWordCount: number | null;
  missingPercent: number | null;
  severity: "low" | "medium" | "critical" | "unknown";
  staticSnippet?: string;
  renderedWithBrowser: boolean;
  browserRenderError?: string;
  playwrightDisabled?: boolean;
  detectedFramework?: string | null;
}

interface AiBotAccessProps {
  /** null when page is not JS-rendered (Tier 1) */
  gap: JsVisibilityGapData | null;
  isJavascriptRendered: boolean;
  detectedFramework?: string | null;
}

// ─── Tier 1: Static page ────────────────────────────────────────────────────

function Tier1StaticPage() {
  return (
    <div className="mb-6 rounded-xl border border-emerald-200 overflow-hidden shadow-sm">
      <div className="h-1.5 bg-emerald-500" />
      <div className="flex items-center gap-3 px-5 py-4 bg-emerald-50">
        <CheckCircle2 className="h-5 w-5 text-emerald-600 shrink-0" />
        <div>
          <span className="font-semibold text-slate-900">AI Crawler Compatibility</span>
          <p className="text-sm text-slate-700 mt-1">
            Your content is fully accessible to all AI bots. No JavaScript rendering required.
          </p>
        </div>
      </div>
    </div>
  );
}

// ─── Tier 2: JS framework with good SSR (gap < 10%) ────────────────────────

function Tier2GoodSSR({
  gap,
  frameworkName,
}: {
  gap: JsVisibilityGapData;
  frameworkName: string;
}) {
  return (
    <div className="mb-6 rounded-xl border border-emerald-200 overflow-hidden shadow-sm">
      <div className="h-1.5 bg-emerald-500" />
      <div className="flex items-start gap-3 px-5 py-4 bg-emerald-50">
        <CheckCircle2 className="mt-0.5 h-5 w-5 text-emerald-600 shrink-0" />
        <div>
          <span className="font-semibold text-slate-900">AI Crawler Compatibility</span>
          <p className="text-sm text-slate-700 mt-1">
            Your site uses <strong>{frameworkName}</strong> but serves content correctly via
            server-side rendering. All AI bots can access your content.
          </p>
          {gap.renderedWordCount != null && (
            <p className="text-xs text-slate-500 mt-2">
              Static: {gap.staticWordCount.toLocaleString()} words · Rendered:{" "}
              {gap.renderedWordCount.toLocaleString()} words
            </p>
          )}
        </div>
      </div>
    </div>
  );
}

// ─── Tier 3: JS framework with real gap (≥ 10%) ────────────────────────────

function Tier3Gap({ gap }: { gap: JsVisibilityGapData }) {
  const [showCrawlerInfo, setShowCrawlerInfo] = useState(false);
  const missingPercent = gap.missingPercent ?? 0;
  const isCritical = missingPercent >= 30;
  const visiblePercent = 100 - missingPercent;

  const sev = isCritical
    ? {
        ribbon: "bg-red-500",
        border: "border-red-200",
        bg: "bg-red-50",
        icon: "text-red-600",
        badgeBg: "bg-red-100 text-red-700 border-red-200",
        barColor: "bg-red-500",
        barTrack: "bg-red-100",
      }
    : {
        ribbon: "bg-amber-500",
        border: "border-amber-200",
        bg: "bg-amber-50",
        icon: "text-amber-600",
        badgeBg: "bg-amber-100 text-amber-700 border-amber-200",
        barColor: "bg-amber-500",
        barTrack: "bg-amber-100",
      };

  return (
    <div className={`mb-6 rounded-xl border ${sev.border} overflow-hidden shadow-sm`}>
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
              {isCritical ? "Critical Gap" : "Partial Gap"}
            </span>
          </div>

          <p className="text-sm text-slate-700">
            {isCritical ? (
              <>
                <strong>{missingPercent}%</strong> of your content is only accessible via Deep
                Crawlers. Fast AI crawlers like GPTBot and ClaudeBot cannot see it.
              </>
            ) : (
              <>
                Some of your content requires JavaScript to load. Fast AI crawlers like GPTBot
                and ClaudeBot may miss <strong>{missingPercent}%</strong> of your content.
              </>
            )}
          </p>

          {/* Concrete word count examples */}
          {gap.renderedWordCount != null && (
            <div className="mt-3 text-sm text-slate-700 space-y-1">
              <p>
                Fast Crawlers (GPTBot, ClaudeBot) see{" "}
                <strong>{gap.staticWordCount.toLocaleString()} words</strong> of your content.
              </p>
              <p>
                Deep Crawlers (Googlebot) see{" "}
                <strong>{gap.renderedWordCount.toLocaleString()} words</strong> of your content.
              </p>
              <p className="font-semibold">
                {missingPercent}% of your content is invisible to Fast Crawlers.
              </p>
            </div>
          )}
        </div>
      </div>

      {/* Gap visualization — only for critical */}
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
              <div className="h-full bg-emerald-500 rounded-md" style={{ width: "100%" }} />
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
                    "repeating-linear-gradient(135deg, transparent, transparent 3px, rgba(239,68,68,0.15) 3px, rgba(239,68,68,0.15) 6px)",
                }}
              >
                {missingPercent >= 20 && (
                  <span className="text-xs font-bold text-red-400">
                    {missingPercent}% invisible
                  </span>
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
                {missingPercent}% of your content is invisible to AI
              </span>
              <p className="text-sm text-slate-600 mt-0.5">
                Most AI crawlers can only see{" "}
                <strong>{gap.staticWordCount.toLocaleString()}</strong> of your{" "}
                <strong>{gap.renderedWordCount.toLocaleString()}</strong> words.
              </p>
            </div>
          </div>
        </div>
      )}

      {/* Crawler types explainer — expandable */}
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
                Fetch HTML like a traditional bot — no JavaScript execution. Cheap and fast,
                used for most AI indexing and citation.
              </p>
            </div>
            <div className="rounded-lg border border-purple-100 bg-purple-50 p-4">
              <div className="flex items-center gap-2 mb-2">
                <Search className="h-4 w-4 text-purple-600" />
                <span className="text-sm font-semibold text-purple-900">Deep Crawlers</span>
                <span className="text-xs text-purple-600">Googlebot, some research bots</span>
              </div>
              <p className="text-sm text-purple-800">
                Render JavaScript with a headless browser. Slower, more expensive — not all AI
                companies do this.
              </p>
            </div>
            <p className="text-sm text-slate-600 bg-slate-50 rounded-lg px-4 py-3 border border-slate-200">
              Your content is currently only fully accessible to deep crawlers. Fast crawlers
              miss <strong>{missingPercent}%</strong> of your page.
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
      </div>
    </div>
  );
}

// ─── Tier 3 Unknown: JS detected but no rendered data ───────────────────────

function Tier3Unknown({ gap }: { gap: JsVisibilityGapData }) {
  const frameworkName = gap.detectedFramework || "a JavaScript framework";
  return (
    <div className="mb-6 rounded-xl border border-slate-200 overflow-hidden shadow-sm">
      <div className="h-1.5 bg-slate-500" />
      <div className="flex items-start gap-3 px-5 py-4 bg-slate-50">
        <AlertTriangle className="mt-0.5 h-5 w-5 text-slate-500 shrink-0" />
        <div>
          <span className="font-semibold text-slate-900">AI Crawler Compatibility</span>
          <p className="text-sm text-slate-700 mt-1">
            Your site uses <strong>{frameworkName}</strong>. The AI bot raw view shows{" "}
            <strong>{gap.staticWordCount.toLocaleString()} words</strong> of main content.
          </p>
          <p className="text-xs text-slate-500 mt-1">
            {gap.playwrightDisabled
              ? "Enable headless browser rendering to measure the full visibility gap."
              : "Browser rendering encountered an error — try re-analyzing the page."}
          </p>
        </div>
      </div>
    </div>
  );
}

// ─── Main export ────────────────────────────────────────────────────────────

export function JsVisibilityGap({ gap }: { gap: JsVisibilityGapData }) {
  // Legacy single-prop usage — delegate to AiBotAccess
  return (
    <AiBotAccess
      gap={gap}
      isJavascriptRendered={true}
      detectedFramework={gap.detectedFramework}
    />
  );
}

export function AiBotAccess({ gap, isJavascriptRendered, detectedFramework }: AiBotAccessProps) {
  // Tier 1: Static page — no JS framework detected
  if (!isJavascriptRendered || !gap) {
    return <Tier1StaticPage />;
  }

  const frameworkName = detectedFramework || gap.detectedFramework || "a JavaScript framework";
  const missingPercent = gap.missingPercent;

  // Unknown gap (Playwright disabled / error)
  if (missingPercent == null) {
    return <Tier3Unknown gap={gap} />;
  }

  // Tier 2: JS framework with good SSR (gap < 10%)
  if (missingPercent < 10) {
    return <Tier2GoodSSR gap={gap} frameworkName={frameworkName} />;
  }

  // Tier 3: Real gap (≥ 10%)
  return <Tier3Gap gap={gap} />;
}
