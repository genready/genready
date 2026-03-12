import { useState } from "react";
import { Card, CardContent } from "@/components/ui/card";
import { CircularProgress } from "@/components/ui/circular-progress";
import { Badge } from "@/components/ui/badge";
import { StatusBadge } from "@/components/status-badge";
import { Shield, FileText, Map as MapIcon, Code2, CheckCircle, AlertTriangle, XCircle, Brain, Eye, ChevronDown, ChevronUp, Monitor, EyeOff, Zap, Search, Info, Server, Code } from "lucide-react";
import { 
  getSimplifiedAnalysis, 
  type DetectedSchema
} from "@/lib/schema-utils";
import { useHelpPanel } from "@/components/ui/help-panel";

interface AnalysisResult {
  status: 'Pass' | 'Warn' | 'Fail';
  message: string;
  recommendation: string | null;
}

interface LLMTxtAnalysisResult extends AnalysisResult {
  isPresent: boolean;
  blocksLLMs: boolean;
}

interface RobotsAnalysisResult extends AnalysisResult {
  isAccessible: boolean;
  blockedGenerativeAgents: string[];
  robotsUrl: string;
}

interface SitemapAnalysisResult extends AnalysisResult {
  sitemapUrl: string | null;
  isAccessibleAndValid: boolean;
}

interface SchemaAnalysisResult extends AnalysisResult {
  detectedSchemas: { type: string; isValid: boolean }[];
}

interface CrawlabilityReport {
  httpsAnalysis: AnalysisResult;
  robotsAnalysis: RobotsAnalysisResult;
  sitemapAnalysis: SitemapAnalysisResult;
  schemaAnalysis: SchemaAnalysisResult;
  llmTxtAnalysis: LLMTxtAnalysisResult; // Added llmTxtAnalysis
  overallScore: number;
  summary: string;
}

interface JsVisibilityGapData {
  staticWordCount: number;
  renderedWordCount: number | null;
  missingPercent: number | null;
  severity: "low" | "medium" | "critical" | "unknown";
  renderedWithBrowser: boolean;
  detectedFramework?: string | null;
}

interface CrawlabilityAnalysisProps {
  data: CrawlabilityReport;
  pageType?: string;
  jsVisibilityGap?: JsVisibilityGapData | null;
}

function getStatusIcon(status: 'Pass' | 'Warn' | 'Fail') {
  switch (status) {
    case 'Pass':
      return <CheckCircle className="w-5 h-5 text-emerald-600" />;
    case 'Warn':
      return <AlertTriangle className="w-5 h-5 text-amber-600" />;
    case 'Fail':
      return <XCircle className="w-5 h-5 text-red-600" />;
  }
}


const SUPPORTIVE_SCHEMA_TYPES = [
  'BreadcrumbList',
  'HowTo',
  'FAQPage',
  'VideoObject',
  'ItemList',
  'CollectionPage',
  'SiteNavigationElement',
  'SearchAction'
];

const SUPPORTIVE_DISPLAY_NAMES: Record<string, string> = {
  'BreadcrumbList': 'Breadcrumbs',
  'HowTo': 'How-To',
  'FAQPage': 'FAQ',
  'VideoObject': 'Video',
  'ItemList': 'Item List',
  'CollectionPage': 'Collection',
  'SiteNavigationElement': 'Navigation',
  'SearchAction': 'Search'
};

function SimplifiedSchemaSection({ 
  detectedSchemas, 
  pageType 
}: { 
  detectedSchemas: DetectedSchema[]; 
  pageType: string;
}) {
  const { healthCheck, gapCheck, heroEntity } = getSimplifiedAnalysis(detectedSchemas, pageType);
  const { openHelp } = useHelpPanel();
  
  const supportiveSchemas = detectedSchemas
    .filter(s => s.type && SUPPORTIVE_SCHEMA_TYPES.includes(s.type) && s.type !== heroEntity?.type)
    .map(s => s.type!)
    .filter((type, index, arr) => arr.indexOf(type) === index);
  
  const getStatusBadge = () => {
    if (healthCheck.status === 'critical') {
      return <StatusBadge status="Fail" />;
    }
    if (healthCheck.status === 'needs-work') {
      return <StatusBadge status="Warn" />;
    }
    return <StatusBadge status="Pass" />;
  };

  return (
    <div className="flex items-start space-x-3 p-4 border border-slate-200 rounded-lg">
      <div className="flex-shrink-0 mt-0.5">
        {healthCheck.status === 'healthy' && <CheckCircle className="w-5 h-5 text-emerald-600" />}
        {healthCheck.status === 'needs-work' && <AlertTriangle className="w-5 h-5 text-amber-600" />}
        {healthCheck.status === 'critical' && <XCircle className="w-5 h-5 text-red-600" />}
      </div>
      <div className="flex-1">
        <div className="flex items-center gap-2 mb-1">
          <Code2 className="w-4 h-4 text-slate-500" />
          <span className="font-medium text-slate-900">Schema Health Check</span>
          {getStatusBadge()}
        </div>
        <p className="text-sm text-slate-600 mb-2">
          {healthCheck.statusText}
          {!healthCheck.isValid && (
            <span>
              {' '}<button onClick={() => openHelp('structured-data')} className="text-primary font-medium hover:underline">Learn more</button>
            </span>
          )}
        </p>
        
        {gapCheck && (
          <div className="mt-3 p-3 bg-slate-50 rounded-lg">
            <div className="flex items-center gap-2 mb-1">
              <FileText className="w-4 h-4 text-slate-500" />
              <span className="text-xs text-slate-500">Page Type Match</span>
            </div>
            <p className="text-sm font-medium text-slate-900">{gapCheck.message}</p>
            {supportiveSchemas.length > 0 && (
              <div className="mt-2 flex items-center gap-2 flex-wrap">
                <span className="text-xs text-slate-500">Also found:</span>
                {supportiveSchemas.map((type) => (
                  <Badge key={type} variant="secondary" className="text-xs">
                    {SUPPORTIVE_DISPLAY_NAMES[type] || type}
                  </Badge>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

// ─── AI Content Access row (replaces standalone JsVisibilityDetail) ─────────

function AiContentVisibilityRow({ jsVisibilityGap, isJsRendered }: { jsVisibilityGap?: JsVisibilityGapData | null; isJsRendered: boolean }) {
  const [expanded, setExpanded] = useState(false);
  const { openHelp } = useHelpPanel();
  
  const missingPercent = jsVisibilityGap?.missingPercent ?? null;
  const hasGap = missingPercent != null && missingPercent >= 10;
  const isCritical = missingPercent != null && missingPercent >= 30;
  const visiblePercent = missingPercent != null ? 100 - missingPercent : 100;

  // Determine status
  let status: 'Pass' | 'Warn' | 'Fail';
  let message: string;
  let recommendation: string | null = null;

  if (!isJsRendered || !jsVisibilityGap) {
    // Static page — no JS framework, fully accessible
    status = 'Pass';
    message = 'Your content is delivered directly in HTML. All AI bots can read it without needing to run JavaScript.';
  } else if (missingPercent == null) {
    // JS detected but couldn't measure
    status = 'Warn';
    message = `Your site uses ${jsVisibilityGap.detectedFramework || 'a JavaScript framework'}. We couldn't fully measure how much content AI bots can see.`;
    recommendation = 'Re-run the analysis or ensure your site responds to our test crawler.';
  } else if (missingPercent < 10) {
    // Good SSR
    status = 'Pass';
    message = `Your site uses ${jsVisibilityGap.detectedFramework || 'JavaScript'} but delivers content properly — AI bots can see all your content.`;
  } else if (isCritical) {
    status = 'Fail';
    message = `${missingPercent}% of your content requires JavaScript to load. Most AI bots (GPTBot, ClaudeBot, PerplexityBot) cannot see it.`;
    recommendation = 'Enable server-side rendering (SSR) or pre-render pages so AI bots receive the full content without JavaScript.';
  } else {
    status = 'Warn';
    message = `${missingPercent}% of your content requires JavaScript. Some AI bots may not see it all.`;
    recommendation = 'Consider server-side rendering to ensure all AI bots get your full content.';
  }

  return (
    <div className="flex items-start gap-3 p-4 border border-slate-200 rounded-lg">
      <div className="flex-shrink-0 mt-0.5">
        {status === 'Pass' && <CheckCircle className="w-5 h-5 text-emerald-600" />}
        {status === 'Warn' && <AlertTriangle className="w-5 h-5 text-amber-600" />}
        {status === 'Fail' && <XCircle className="w-5 h-5 text-red-600" />}
      </div>
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2 mb-1">
          <Eye className="w-4 h-4 text-slate-500" />
          <span className="font-medium text-slate-900">AI Content Visibility</span>
          <StatusBadge status={status} />
          <button
            onClick={() => openHelp('content-visibility')}
            className="text-slate-400 hover:text-slate-600 transition-colors"
            title="What is AI content visibility?"
          >
            <Info className="w-4 h-4" />
          </button>
        </div>
        <p className="text-sm text-slate-600 mb-2">
          {message}{' '}
          <button onClick={() => openHelp('content-visibility')} className="text-primary font-medium hover:underline">
            Learn more
          </button>
        </p>
        {recommendation && (
          <p className="text-sm text-blue-700 bg-blue-50 p-2 rounded">
            💡 {recommendation}
          </p>
        )}

        {/* Expandable detail for pages with a real gap */}
        {hasGap && jsVisibilityGap?.renderedWordCount != null && (
          <div className="mt-3">
            <button
              onClick={() => setExpanded(!expanded)}
              className="flex items-center gap-1.5 text-sm font-medium text-slate-700 hover:text-slate-900 transition-colors"
            >
              {expanded ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
              <span>View content visibility details</span>
            </button>

            {expanded && (
              <div className="mt-3 space-y-4">
                {/* Bar visualization */}
                <div className="rounded-lg border border-slate-200 bg-white p-4">
                  <p className="text-xs font-semibold text-slate-500 uppercase tracking-wide mb-3">
                    Content Visibility
                  </p>

                  {/* Browser bar */}
                  <div className="mb-2">
                    <div className="flex items-center justify-between mb-1">
                      <span className="flex items-center gap-1.5 text-xs font-medium text-emerald-700">
                        <Monitor className="w-3.5 h-3.5" /> Browser view
                      </span>
                      <span className="text-xs font-bold text-emerald-700">
                        {jsVisibilityGap.renderedWordCount!.toLocaleString()} words
                      </span>
                    </div>
                    <div className="h-5 rounded-md bg-emerald-100 overflow-hidden relative">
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
                        <EyeOff className="w-3.5 h-3.5" /> AI bot view
                      </span>
                      <span className="text-xs font-bold text-red-700">
                        {jsVisibilityGap.staticWordCount.toLocaleString()} words
                      </span>
                    </div>
                    <div className="h-5 rounded-md bg-red-100 overflow-hidden relative">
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
                        {(missingPercent ?? 0) >= 20 && (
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
                </div>

                {/* Crawler type explainer */}
                <div className="space-y-2">
                  <div className="rounded-lg border border-blue-100 bg-blue-50 p-3">
                    <div className="flex items-center gap-2 mb-1">
                      <Zap className="h-4 w-4 text-blue-600" />
                      <span className="text-sm font-semibold text-blue-900">Fast AI Crawlers</span>
                      <span className="text-xs text-blue-600">GPTBot, ClaudeBot, PerplexityBot</span>
                    </div>
                    <p className="text-sm text-blue-800">
                      Read your HTML directly — no JavaScript. Used by most AI services for indexing and citations.
                    </p>
                  </div>
                  <div className="rounded-lg border border-purple-100 bg-purple-50 p-3">
                    <div className="flex items-center gap-2 mb-1">
                      <Search className="h-4 w-4 text-purple-600" />
                      <span className="text-sm font-semibold text-purple-900">Deep Crawlers</span>
                      <span className="text-xs text-purple-600">Googlebot, some research bots</span>
                    </div>
                    <p className="text-sm text-purple-800">
                      Run JavaScript in a browser. Slower, more expensive — not all AI companies do this.
                    </p>
                  </div>
                </div>

                {/* Fix links for critical */}
                {isCritical && (
                  <div className="space-y-1.5">
                    <p className="text-xs font-semibold text-slate-500 uppercase tracking-wide">Learn how to fix this</p>
                    <a
                      href="/blog/how-to-fix-javascript-rendering-for-ai-crawlers"
                      className="flex items-center gap-2 text-sm text-blue-600 hover:text-blue-800 hover:underline font-medium"
                    >
                      <Code className="h-3.5 w-3.5 shrink-0" />
                      Practical SSR &amp; Prerendering Guide →
                    </a>
                    <a
                      href="/help/fixing-javascript-rendering-for-ai-visibility"
                      className="flex items-center gap-2 text-sm text-blue-600 hover:text-blue-800 hover:underline font-medium"
                    >
                      <Info className="h-3.5 w-3.5 shrink-0" />
                      Quick overview: Fixing JS rendering for AI →
                    </a>
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

// ─── Bot Access Rules (merged robots.txt + llm.txt) ────────────────────────

function BotAccessRulesRow({ 
  robotsAnalysis, 
  llmTxtAnalysis 
}: { 
  robotsAnalysis: RobotsAnalysisResult; 
  llmTxtAnalysis: LLMTxtAnalysisResult;
}) {
  // Combined status: worst of the two
  const combinedStatus: 'Pass' | 'Warn' | 'Fail' = 
    robotsAnalysis.status === 'Fail' || llmTxtAnalysis.status === 'Fail' ? 'Fail'
    : robotsAnalysis.status === 'Warn' || llmTxtAnalysis.status === 'Warn' ? 'Warn'
    : 'Pass';

  return (
    <div className="flex items-start gap-3 p-4 border border-slate-200 rounded-lg">
      <div className="flex-shrink-0 mt-0.5">
        {combinedStatus === 'Pass' && <CheckCircle className="w-5 h-5 text-emerald-600" />}
        {combinedStatus === 'Warn' && <AlertTriangle className="w-5 h-5 text-amber-600" />}
        {combinedStatus === 'Fail' && <XCircle className="w-5 h-5 text-red-600" />}
      </div>
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2 mb-1">
          <FileText className="w-4 h-4 text-slate-500" />
          <span className="font-medium text-slate-900">Bot Access Rules</span>
          <StatusBadge status={combinedStatus} />
        </div>

        {/* robots.txt */}
        <div className="mb-3">
          <div className="flex items-center gap-2 mb-1">
            <span className="text-xs font-semibold text-slate-500 uppercase tracking-wide">robots.txt</span>
            <StatusBadge status={robotsAnalysis.status} />
          </div>
          <p className="text-sm text-slate-600">{robotsAnalysis.message}</p>
          {robotsAnalysis.recommendation && (
            <p className="text-sm text-blue-700 bg-blue-50 p-2 rounded mt-1">
              💡 {robotsAnalysis.recommendation}
            </p>
          )}
          {robotsAnalysis.blockedGenerativeAgents.length > 0 && (
            <div className="mt-1 text-sm text-slate-600">
              <strong>Blocked AI agents:</strong> {robotsAnalysis.blockedGenerativeAgents.join(', ')}
            </div>
          )}
        </div>

        {/* llm.txt */}
        <div className="pt-3 border-t border-slate-100">
          <div className="flex items-center gap-2 mb-1">
            <span className="text-xs font-semibold text-slate-500 uppercase tracking-wide">llm.txt</span>
            <StatusBadge status={llmTxtAnalysis.status} />
          </div>
          <p className="text-sm text-slate-600">{llmTxtAnalysis.message}</p>
          {llmTxtAnalysis.recommendation && (
            <p className="text-sm text-blue-700 bg-blue-50 p-2 rounded mt-1">
              💡 {llmTxtAnalysis.recommendation}
            </p>
          )}
        </div>
      </div>
    </div>
  );
}

export function CrawlabilityAnalysis({ data, pageType = 'Unknown', jsVisibilityGap }: CrawlabilityAnalysisProps) {
  const report = data;

  return (
    <Card id="crawlability" className="border-0 shadow-lg shadow-slate-200/50 rounded-2xl overflow-hidden">
      <CardContent className="p-6 sm:p-8 md:p-10">
        <div className="flex items-center gap-3 mb-6 sm:mb-8">
          <CircularProgress
            value={report.overallScore}
            label=""
            color="blue"
            size="sm"
          />
          <h3 className="text-lg sm:text-xl font-semibold text-slate-900">
            Crawlability Analysis
          </h3>
        </div>

        {/* Summary */}
        <div className="mb-6 p-4 bg-slate-50 rounded-lg">
          <p className="text-sm text-slate-700">{report.summary}</p>
        </div>

        {/* Analysis Details */}
        <div className="space-y-4">
          {/* 1. AI Content Visibility */}
          <AiContentVisibilityRow jsVisibilityGap={jsVisibilityGap} isJsRendered={!!jsVisibilityGap} />

          {/* 2. XML Sitemap */}
          <div className="flex items-start space-x-3 p-4 border border-slate-200 rounded-lg">
            <div className="flex-shrink-0 mt-0.5">
              {getStatusIcon(report.sitemapAnalysis.status)}
            </div>
            <div className="flex-1">
              <div className="flex items-center space-x-2 mb-1">
                <MapIcon className="w-4 h-4 text-slate-500" />
                <span className="font-medium text-slate-900">XML Sitemap</span>
                <StatusBadge status={report.sitemapAnalysis.status} />
              </div>
              <p className="text-sm text-slate-600 mb-2">{report.sitemapAnalysis.message}</p>

              {report.sitemapAnalysis.sitemapUrl && (
                <div className="mb-2">
                  <p className="text-xs text-slate-500 mb-1">Sitemap URL:</p>
                  <code className="text-xs bg-slate-100 px-2 py-1 rounded font-mono">
                    {report.sitemapAnalysis.sitemapUrl}
                  </code>
                </div>
              )}

              {report.sitemapAnalysis.recommendation && (
                <p className="text-xs text-slate-500 bg-slate-100 p-2 rounded">
                  <strong>Recommendation:</strong> {report.sitemapAnalysis.recommendation}
                </p>
              )}
            </div>
          </div>

          {/* 3. Schema Health Check */}
          <SimplifiedSchemaSection 
            detectedSchemas={report.schemaAnalysis.detectedSchemas as DetectedSchema[]}
            pageType={pageType}
          />

          {/* 4. Bot Access Rules (merged robots.txt + llm.txt) */}
          <BotAccessRulesRow 
            robotsAnalysis={report.robotsAnalysis}
            llmTxtAnalysis={report.llmTxtAnalysis}
          />

          {/* 5. HTTPS Security */}
          <div className="flex items-start space-x-3 p-4 border border-slate-200 rounded-lg">
            <div className="flex-shrink-0 mt-0.5">
              {getStatusIcon(report.httpsAnalysis.status)}
            </div>
            <div className="flex-1">
              <div className="flex items-center space-x-2 mb-1">
                <Shield className="w-4 h-4 text-slate-500" />
                <span className="font-medium text-slate-900">HTTPS Security</span>
                <StatusBadge status={report.httpsAnalysis.status} />
              </div>
              <p className="text-sm text-slate-600 mb-2">{report.httpsAnalysis.message}</p>
              {report.httpsAnalysis.recommendation && (
                <p className="text-xs text-slate-500 bg-slate-100 p-2 rounded">
                  <strong>Recommendation:</strong> {report.httpsAnalysis.recommendation}
                </p>
              )}
            </div>
          </div>

        </div>
      </CardContent>
    </Card>
  );
}