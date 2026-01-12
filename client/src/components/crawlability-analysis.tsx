import { Card, CardContent } from "@/components/ui/card";
import { CircularProgress } from "@/components/ui/circular-progress";
import { Badge } from "@/components/ui/badge";
import { StatusBadge } from "@/components/status-badge";
import { Shield, FileText, Map, Code2, CheckCircle, AlertTriangle, XCircle, Brain } from "lucide-react";
import { 
  getSimplifiedAnalysis, 
  type DetectedSchema 
} from "@/lib/schema-utils";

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


function SimplifiedSchemaSection({ 
  detectedSchemas, 
  pageType 
}: { 
  detectedSchemas: DetectedSchema[]; 
  pageType: string;
}) {
  const { healthCheck, heroEntity, gapCheck, secondarySchemas, nestedCounts, keyProperties } = getSimplifiedAnalysis(detectedSchemas, pageType);
  const IconComponent = heroEntity?.icon || Code2;
  
  const hasNestedData = nestedCounts.ratings > 0 || nestedCounts.offers > 0 || nestedCounts.reviews > 0;
  const hasSecondary = secondarySchemas.length > 0;
  const hasKeyProps = keyProperties && keyProperties.properties.length > 0;

  return (
    <div className="p-4 border border-slate-200 rounded-lg space-y-3">
      <div className="flex items-center justify-between mb-2">
        <div className="flex items-center gap-2">
          <Code2 className="w-4 h-4 text-slate-500" />
          <span className="font-medium text-slate-900">Schema Health Check</span>
        </div>
        {pageType && pageType !== 'Unknown' && (
          <Badge variant="outline" className="text-xs text-slate-600 border-slate-300">
            Page Type: {pageType}
          </Badge>
        )}
      </div>

      <div className={`flex items-center gap-3 p-3 rounded-lg ${healthCheck.bgColor} border ${healthCheck.borderColor}`}>
        <span className="text-2xl">{healthCheck.emoji}</span>
        <div className="flex-1">
          <div className="flex items-center gap-2 mb-0.5">
            {healthCheck.status === 'critical' && (
              <Badge variant="destructive" className="text-xs">Critical Error</Badge>
            )}
            {healthCheck.status === 'needs-work' && (
              <Badge className="bg-amber-500 hover:bg-amber-600 text-xs">Needs Work</Badge>
            )}
            {healthCheck.status === 'healthy' && (
              <Badge className="bg-emerald-500 hover:bg-emerald-600 text-xs">Healthy</Badge>
            )}
            {keyProperties?.isValid === true && !keyProperties.hasErrors && (
              <Badge variant="outline" className="text-xs text-emerald-600 border-emerald-300">
                <CheckCircle className="w-3 h-3 mr-1" /> Valid
              </Badge>
            )}
            {keyProperties?.isValid === false && (
              <Badge variant="outline" className="text-xs text-red-600 border-red-300">
                <XCircle className="w-3 h-3 mr-1" /> Invalid
              </Badge>
            )}
            {keyProperties?.hasErrors && keyProperties.isValid !== false && (
              <Badge variant="outline" className="text-xs text-red-600 border-red-300">
                {keyProperties.errorCount} Error{keyProperties.errorCount > 1 ? 's' : ''}
              </Badge>
            )}
            {keyProperties?.hasWarnings && (
              <Badge variant="outline" className="text-xs text-amber-600 border-amber-300">
                {keyProperties.warningCount} Warning{keyProperties.warningCount > 1 ? 's' : ''}
              </Badge>
            )}
          </div>
          <p className={`text-sm font-medium ${healthCheck.color}`}>{healthCheck.statusText}</p>
        </div>
      </div>

      {heroEntity && (
        <div className={`flex items-center gap-3 p-3 rounded-lg ${heroEntity.found ? 'bg-blue-50/50 border-primary/20' : 'bg-slate-50 border-slate-200'} border`}>
          <div className={`w-10 h-10 rounded-lg flex items-center justify-center ${heroEntity.found ? 'bg-primary/10' : 'bg-slate-100'}`}>
            <IconComponent className={`w-5 h-5 ${heroEntity.found ? 'text-primary' : 'text-slate-400'}`} />
          </div>
          <div className="flex-1">
            <p className="text-xs text-slate-500">Main Entity</p>
            <p className="text-sm font-semibold text-slate-900">
              {heroEntity.displayName}
              {hasNestedData && (
                <span className="text-xs font-normal text-slate-500 ml-2">
                  {nestedCounts.reviews > 0 && `${nestedCounts.reviews} Review${nestedCounts.reviews > 1 ? 's' : ''}`}
                  {nestedCounts.reviews > 0 && nestedCounts.ratings > 0 && ', '}
                  {nestedCounts.ratings > 0 && `${nestedCounts.ratings} Rating${nestedCounts.ratings > 1 ? 's' : ''}`}
                  {(nestedCounts.reviews > 0 || nestedCounts.ratings > 0) && nestedCounts.offers > 0 && ', '}
                  {nestedCounts.offers > 0 && `${nestedCounts.offers} Offer${nestedCounts.offers > 1 ? 's' : ''}`}
                </span>
              )}
            </p>
            <p className={`text-xs ${heroEntity.found ? 'text-emerald-600' : 'text-amber-600'}`}>
              {heroEntity.statusText}
            </p>
            {hasKeyProps && (
              <p className="text-xs text-slate-400 mt-1">
                Properties: {keyProperties.properties.join(', ')}
              </p>
            )}
          </div>
          {heroEntity.found ? (
            <CheckCircle className="w-5 h-5 text-emerald-500" />
          ) : (
            <AlertTriangle className="w-5 h-5 text-amber-500" />
          )}
        </div>
      )}

      {hasSecondary && (
        <div className="flex items-center gap-2 text-xs text-slate-500 px-1">
          <span>+{secondarySchemas.length} more:</span>
          <span className="text-slate-600">
            {secondarySchemas.map(s => s.displayName).join(', ')}
          </span>
        </div>
      )}

      <div className={`flex items-center gap-2 p-3 rounded-lg ${gapCheck.matches ? 'bg-emerald-50 border-emerald-200' : 'bg-red-50 border-red-200'} border`}>
        <span className="text-lg">{gapCheck.icon}</span>
        <p className={`text-sm font-medium ${gapCheck.matches ? 'text-emerald-700' : 'text-red-700'}`}>
          {gapCheck.message}
        </p>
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
                <Map className="w-4 h-4 text-slate-500" />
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