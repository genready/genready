import { Card, CardContent } from "@/components/ui/card";
import { CircularProgress } from "@/components/ui/circular-progress";
import { Badge } from "@/components/ui/badge";
import { Shield, FileText, Map, Code2, CheckCircle, AlertTriangle, XCircle, Brain } from "lucide-react";
import { SchemaRecommendationDisplay } from "./schema-recommendation-display";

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

function getStatusColor(status: 'Pass' | 'Warn' | 'Fail') {
  switch (status) {
    case 'Pass':
      return 'emerald';
    case 'Warn':
      return 'amber';
    case 'Fail':
      return 'red';
  }
}

function getStatusVariant(status: 'Pass' | 'Warn' | 'Fail') {
  switch (status) {
    case 'Pass':
      return 'default';
    case 'Warn':
      return 'secondary';
    case 'Fail':
      return 'destructive';
  }
}


export function CrawlabilityAnalysis({ data }: CrawlabilityAnalysisProps) {
  const report = data; // Alias for easier access, matching the change snippet

  return (
    <Card>
      <CardContent className="p-6">
        <div className="flex items-center justify-between mb-6">
          <h3 className="text-lg font-semibold text-slate-900 flex items-center space-x-2">
            <Shield className="w-5 h-5 text-primary" />
            <span>Crawlability Analysis</span>
          </h3>
          <div className="flex items-center space-x-3">
            <CircularProgress
              value={report.overallScore}
              label=""
              color="blue"
              size="sm"
            />
          </div>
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
                <Badge variant={getStatusVariant(report.httpsAnalysis.status)}>
                  {report.httpsAnalysis.status}
                </Badge>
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
                <Badge variant={getStatusVariant(report.robotsAnalysis.status)}>
                  {report.robotsAnalysis.status}
                </Badge>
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
                <Badge variant={getStatusVariant(report.llmTxtAnalysis.status)}>
                  {report.llmTxtAnalysis.status}
                </Badge>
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
                <Badge variant={getStatusVariant(report.sitemapAnalysis.status)}>
                  {report.sitemapAnalysis.status}
                </Badge>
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

          {/* Schema Analysis */}
          <div className="flex items-start space-x-3 p-4 border border-slate-200 rounded-lg">
            <div className="flex-shrink-0 mt-0.5">
              {getStatusIcon(report.schemaAnalysis.status)}
            </div>
            <div className="flex-1">
              <div className="flex items-center space-x-2 mb-1">
                <Code2 className="w-4 h-4 text-slate-500" />
                <span className="font-medium text-slate-900">Schema Markup</span>
                <Badge variant={getStatusVariant(report.schemaAnalysis.status)}>
                  {report.schemaAnalysis.status}
                </Badge>
              </div>
              <p className="text-sm text-slate-600 mb-2">{report.schemaAnalysis.message}</p>

              {report.schemaAnalysis.detectedSchemas.length > 0 && (
                <div className="mb-2">
                  <p className="text-xs text-slate-500 mb-1">Detected Schema Types:</p>
                  <div className="flex flex-wrap gap-1">
                    {report.schemaAnalysis.detectedSchemas.map((schema, index) => (
                      <div key={index} className="flex items-center gap-1">
                        <Badge
                          variant={schema.isValid ? "default" : "destructive"}
                          className="text-xs"
                        >
                          {schema.type} {!schema.isValid && '(Invalid)'}
                        </Badge>
                        <span className="text-xs text-slate-500 italic">
                          ({schema.format || 'unknown'})
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {report.schemaAnalysis.recommendation && (
                <SchemaRecommendationDisplay recommendation={report.schemaAnalysis.recommendation} />
              )}
            </div>
          </div>
        </div>
      </CardContent>
    </Card>
  );
}