import { AlertTriangle, EyeOff, Eye, TrendingDown, Code, Monitor } from "lucide-react";

interface JsVisibilityGapData {
  staticWordCount: number;
  renderedWordCount: number | null;
  missingPercent: number | null;
  severity: 'low' | 'medium' | 'critical' | 'unknown';
  staticSnippet?: string;
  renderedWithBrowser: boolean;
  browserRenderError?: string;
  playwrightDisabled?: boolean;
}

interface JsVisibilityGapProps {
  gap: JsVisibilityGapData;
}

const SEVERITY_CONFIG = {
  critical: {
    ribbon: 'bg-red-500',
    border: 'border-red-200',
    bg: 'bg-red-50',
    icon: 'text-red-500',
    label: 'Critical AI Visibility Gap',
    barColor: 'bg-red-500',
    barTrack: 'bg-red-100',
  },
  medium: {
    ribbon: 'bg-orange-500',
    border: 'border-orange-200',
    bg: 'bg-orange-50',
    icon: 'text-orange-500',
    label: 'Significant AI Visibility Gap',
    barColor: 'bg-orange-500',
    barTrack: 'bg-orange-100',
  },
  low: {
    ribbon: 'bg-amber-500',
    border: 'border-amber-200',
    bg: 'bg-amber-50',
    icon: 'text-amber-500',
    label: 'Partial AI Visibility Gap',
    barColor: 'bg-amber-500',
    barTrack: 'bg-amber-100',
  },
  unknown: {
    ribbon: 'bg-slate-500',
    border: 'border-slate-200',
    bg: 'bg-slate-50',
    icon: 'text-slate-500',
    label: 'AI Visibility Gap Detected',
    barColor: 'bg-slate-400',
    barTrack: 'bg-slate-100',
  },
};

export function JsVisibilityGap({ gap }: JsVisibilityGapProps) {
  const hasGap = typeof gap.staticWordCount === 'number';
  const sev = SEVERITY_CONFIG[gap.severity] ?? SEVERITY_CONFIG.medium;
  const visiblePercent = gap.missingPercent != null ? 100 - gap.missingPercent : null;

  return (
    <div className={`mb-6 rounded-xl border ${sev.border} overflow-hidden shadow-sm`}>

      {/* Severity ribbon */}
      <div className={`h-1.5 ${sev.ribbon}`} />

      {/* Header */}
      <div className={`flex items-start gap-3 px-5 py-4 ${sev.bg}`}>
        <AlertTriangle className={`mt-0.5 h-5 w-5 shrink-0 ${sev.icon}`} />
        <div className="flex-1 min-w-0">
          <div className="flex flex-wrap items-center gap-2 mb-2">
            <span className="font-semibold text-slate-900">JavaScript-rendered page detected</span>
            <span className={`inline-flex items-center gap-1 text-xs font-semibold px-2 py-0.5 rounded-full border
              ${gap.severity === 'critical' ? 'bg-red-100 text-red-700 border-red-200' :
                gap.severity === 'medium' ? 'bg-orange-100 text-orange-700 border-orange-200' :
                gap.severity === 'low' ? 'bg-amber-100 text-amber-700 border-amber-200' :
                'bg-slate-100 text-slate-600 border-slate-200'}`}>
              <TrendingDown className="h-3 w-3" />
              {sev.label}
            </span>
          </div>

          <div className="text-sm text-slate-700 space-y-2">
            <p>
              AI bots (like ChatGPT, Perplexity, or Claude) use <strong>lightweight crawlers</strong> that read raw HTML without executing JavaScript. If your site relies on JS to render content, these bots see an empty shell.
            </p>
            <p className="text-xs text-slate-500">
              Only a handful of AI crawlers (like Google's) can render JavaScript. Most cannot.
            </p>
          </div>
        </div>
      </div>

      {/* Visibility gap visualization */}
      {hasGap && (
        <div className="border-t border-slate-200 bg-white px-5 py-5">

          {/* ── Visual bar comparison ── */}
          {gap.missingPercent != null && gap.renderedWordCount != null && (
            <div className="mb-5">
              <p className="text-xs font-semibold text-slate-500 uppercase tracking-wide mb-3">Content Visibility</p>

              {/* Full content bar (what browsers see) */}
              <div className="mb-2">
                <div className="flex items-center justify-between mb-1">
                  <span className="flex items-center gap-1.5 text-xs font-medium text-emerald-700">
                    <Monitor className="w-3.5 h-3.5" /> Browser view
                  </span>
                  <span className="text-xs font-bold text-emerald-700">{gap.renderedWordCount.toLocaleString()} words</span>
                </div>
                <div className="h-6 rounded-md bg-emerald-100 overflow-hidden relative">
                  <div className="h-full bg-emerald-500 rounded-md" style={{ width: '100%' }} />
                  <span className="absolute inset-0 flex items-center justify-center text-xs font-bold text-white">100%</span>
                </div>
              </div>

              {/* AI bot bar (what bots see) */}
              <div>
                <div className="flex items-center justify-between mb-1">
                  <span className="flex items-center gap-1.5 text-xs font-medium text-red-700">
                    <EyeOff className="w-3.5 h-3.5" /> AI bot view
                  </span>
                  <span className="text-xs font-bold text-red-700">{gap.staticWordCount.toLocaleString()} words</span>
                </div>
                <div className="h-6 rounded-md bg-red-100 overflow-hidden relative">
                  <div
                    className="h-full bg-red-500 rounded-md transition-all duration-700"
                    style={{ width: `${visiblePercent}%` }}
                  />
                  {/* Gap area with stripes */}
                  <div
                    className="absolute top-0 right-0 h-full flex items-center justify-center"
                    style={{
                      width: `${gap.missingPercent}%`,
                      backgroundImage: 'repeating-linear-gradient(135deg, transparent, transparent 3px, rgba(239,68,68,0.15) 3px, rgba(239,68,68,0.15) 6px)',
                    }}
                  >
                    {gap.missingPercent >= 20 && (
                      <span className="text-xs font-bold text-red-400">{gap.missingPercent}% invisible</span>
                    )}
                  </div>
                  <span className="absolute left-2 inset-y-0 flex items-center text-xs font-bold text-white">
                    {visiblePercent}%
                  </span>
                </div>
              </div>

              {/* Data loss callout */}
              <div className={`mt-3 rounded-lg border px-4 py-3 flex items-center gap-3 ${sev.border} ${sev.bg}`}>
                <TrendingDown className={`h-5 w-5 flex-shrink-0 ${sev.icon}`} />
                <div>
                  <span className="font-bold text-slate-900 text-base">
                    {gap.missingPercent}% of your content is invisible to AI
                  </span>
                  <p className="text-sm text-slate-600 mt-0.5">
                    Most AI crawlers can only see <strong>{gap.staticWordCount.toLocaleString()}</strong> of your <strong>{gap.renderedWordCount.toLocaleString()}</strong> words.
                  </p>
                </div>
              </div>
            </div>
          )}

          {/* ── Before/After preview ── */}
          <div className="mb-4">
            <p className="text-xs font-semibold text-slate-500 uppercase tracking-wide mb-3">
              {gap.missingPercent != null ? 'What AI Bots Actually See' : 'AI Bot Raw View'}
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {/* Bot view — dark terminal style */}
              <div className="rounded-lg border border-slate-700 bg-slate-900 overflow-hidden">
                <div className="flex items-center gap-2 px-3 py-2 bg-slate-800 border-b border-slate-700">
                  <Code className="w-3.5 h-3.5 text-red-400" />
                  <span className="text-xs font-mono text-red-400">AI Bot — Raw HTML</span>
                  <span className="ml-auto text-xs font-mono text-slate-500">{gap.staticWordCount} words (total page text)</span>
                </div>
                <div className="p-3 max-h-32 overflow-hidden relative">
                  <p className="text-xs font-mono text-slate-400 leading-relaxed whitespace-pre-wrap break-all">
                    {gap.staticSnippet
                      ? gap.staticSnippet.slice(0, 200) + (gap.staticSnippet.length > 200 ? '…' : '')
                      : '(empty — no readable content in raw HTML)'}
                  </p>
                  <div className="absolute bottom-0 left-0 right-0 h-8 bg-gradient-to-t from-slate-900 to-transparent" />
                </div>
              </div>

              {/* Human/browser view */}
              <div className="rounded-lg border border-emerald-200 bg-white overflow-hidden">
                <div className="flex items-center gap-2 px-3 py-2 bg-emerald-50 border-b border-emerald-200">
                  <Monitor className="w-3.5 h-3.5 text-emerald-600" />
                  <span className="text-xs font-medium text-emerald-700">Browser — Rendered Page</span>
                  {gap.renderedWordCount != null && (
                    <span className="ml-auto text-xs font-medium text-emerald-600">{gap.renderedWordCount.toLocaleString()} words</span>
                  )}
                </div>
                <div className="p-3 max-h-32 overflow-hidden relative">
                  {gap.renderedWordCount != null ? (
                    <div className="space-y-2">
                      <div className="h-3 bg-emerald-100 rounded w-3/4" />
                      <div className="h-2 bg-slate-100 rounded w-full" />
                      <div className="h-2 bg-slate-100 rounded w-5/6" />
                      <div className="h-2 bg-slate-100 rounded w-full" />
                      <div className="h-2 bg-slate-100 rounded w-4/6" />
                      <div className="h-3 bg-emerald-100 rounded w-2/3 mt-3" />
                      <div className="h-2 bg-slate-100 rounded w-full" />
                      <div className="h-2 bg-slate-100 rounded w-5/6" />
                    </div>
                  ) : (
                    <div className="text-center py-4">
                      <Eye className="w-5 h-5 text-slate-300 mx-auto mb-1.5" />
                      <p className="text-xs text-slate-400">
                        {gap.playwrightDisabled
                          ? 'Enable headless rendering to preview'
                          : 'Browser preview not available'}
                      </p>
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>

          {/* Unknown gap (Playwright disabled or render error) */}
          {gap.missingPercent == null && (
            <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 flex items-start gap-3 mb-4">
              <AlertTriangle className="h-4 w-4 text-amber-500 mt-0.5 flex-shrink-0" />
              <p className="text-sm text-amber-800">
                {gap.playwrightDisabled ? (
                  <><strong>Data loss % unknown.</strong> The AI bot raw view shows <strong>{gap.staticWordCount} words</strong>. Enable headless browser rendering to measure what's being missed.</>
                ) : (
                  <><strong>Data loss % unknown.</strong> The AI bot raw view shows <strong>{gap.staticWordCount} words</strong>. Browser rendering encountered an error — try re-analyzing the page.</>
                )}
              </p>
            </div>
          )}

          {/* Fix advice */}
          <div className="text-xs text-slate-600 bg-slate-50 rounded-lg px-4 py-3 border border-slate-200">
            <span className="font-semibold text-slate-700">How to fix:</span>{' '}
            Use Server-Side Rendering (SSR) or Static Site Generation (SSG) so content is in the raw HTML.
            Frameworks like Next.js, Nuxt, Astro, and Gatsby all support this.
          </div>
        </div>
      )}
    </div>
  );
}
