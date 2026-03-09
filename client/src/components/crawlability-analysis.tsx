import { Card, CardContent } from "@/components/ui/card";
import { CircularProgress } from "@/components/ui/circular-progress";
import { Badge } from "@/components/ui/badge";
import { StatusBadge } from "@/components/status-badge";
import { Shield, FileText, Map as MapIcon, Code2, CheckCircle, AlertTriangle, XCircle, Brain } from "lucide-react";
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

interface CrawlabilityAnalysisProps {
  data: CrawlabilityReport;
  pageType?: string;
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

export function CrawlabilityAnalysis({ data, pageType = 'Unknown' }: CrawlabilityAnalysisProps) {
  const report = data; // Alias for easier access, matching the change snippet

  return (
    <Card className="border-0 shadow-lg shadow-slate-200/50 rounded-2xl overflow-hidden">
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
          {/* HTTPS Analysis */}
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

          {/* Robots.txt Analysis */}
          <div className="flex items-start gap-3 p-4 border rounded-lg">
            <div className="flex-shrink-0 mt-0.5">
              {report.robotsAnalysis.status === 'Pass' && <CheckCircle className="w-5 h-5 text-green-600" />}
              {report.robotsAnalysis.status === 'Warn' && <AlertTriangle className="w-5 h-5 text-yellow-600" />}
              {report.robotsAnalysis.status === 'Fail' && <XCircle className="w-5 h-5 text-red-600" />}
            </div>
            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-2 mb-1">
                <FileText className="w-4 h-4 text-gray-600" />
                <h3 className="text-sm font-semibold text-gray-900">robots.txt</h3>
                <StatusBadge status={report.robotsAnalysis.status} />
              </div>
              <p className="text-sm text-gray-700 mb-2">{report.robotsAnalysis.message}</p>
              {report.robotsAnalysis.recommendation && (
                <p className="text-sm text-blue-700 bg-blue-50 p-2 rounded">
                  💡 {report.robotsAnalysis.recommendation}
                </p>
              )}
              {report.robotsAnalysis.blockedGenerativeAgents.length > 0 && (
                <div className="mt-2 text-sm text-gray-600">
                  <strong>Blocked AI agents:</strong> {report.robotsAnalysis.blockedGenerativeAgents.join(', ')}
                </div>
              )}
            </div>
          </div>

          {/* LLM.txt Analysis */}
          <div className="flex items-start gap-3 p-4 border rounded-lg">
            <div className="flex-shrink-0 mt-0.5">
              {report.llmTxtAnalysis.status === 'Pass' && <CheckCircle className="w-5 h-5 text-green-600" />}
              {report.llmTxtAnalysis.status === 'Warn' && <AlertTriangle className="w-5 h-5 text-yellow-600" />}
              {report.llmTxtAnalysis.status === 'Fail' && <XCircle className="w-5 h-5 text-red-600" />}
            </div>
            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-2 mb-1">
                <Brain className="w-4 h-4 text-gray-600" />
                <h3 className="text-sm font-semibold text-gray-900">llm.txt</h3>
                <StatusBadge status={report.llmTxtAnalysis.status} />
              </div>
              <p className="text-sm text-gray-700 mb-2">{report.llmTxtAnalysis.message}</p>
              {report.llmTxtAnalysis.recommendation && (
                <p className="text-sm text-blue-700 bg-blue-50 p-2 rounded">
                  💡 {report.llmTxtAnalysis.recommendation}
                </p>
              )}
              {report.llmTxtAnalysis.isPresent && (
                <div className="mt-2 text-sm text-gray-600">
                  <strong>Status:</strong> {report.llmTxtAnalysis.blocksLLMs ? 'Blocks LLMs' : 'Allows LLMs'}
                </div>
              )}
            </div>
          </div>

          {/* Sitemap Analysis */}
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

          {/* Schema Analysis - Simplified */}
          <SimplifiedSchemaSection 
            detectedSchemas={report.schemaAnalysis.detectedSchemas as DetectedSchema[]}
            pageType={pageType}
          />
        </div>
      </CardContent>
    </Card>
  );
}