import { Card, CardContent } from "@/components/ui/card";
import { CircularProgress } from "@/components/ui/circular-progress";
import { Badge } from "@/components/ui/badge";
import { Shield, FileText, Map, Code2, CheckCircle, AlertTriangle, XCircle } from "lucide-react";

interface AnalysisResult {
  status: 'Pass' | 'Warn' | 'Fail';
  message: string;
  recommendation: string | null;
}

interface CrawlabilityReport {
  httpsAnalysis: AnalysisResult;
  robotsAnalysis: AnalysisResult & {
    isAccessible: boolean;
    blockedGenerativeAgents: string[];
    robotsUrl: string;
  };
  sitemapAnalysis: AnalysisResult & {
    sitemapUrl: string | null;
    isAccessibleAndValid: boolean;
  };
  schemaAnalysis: AnalysisResult & {
    detectedSchemas: { type: string; isValid: boolean }[];
  };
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

export function CrawlabilityAnalysis({ data }: CrawlabilityAnalysisProps) {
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
              value={data.overallScore}
              label={`${data.overallScore}/100`}
              color="blue"
              size="md"
            />
          </div>
        </div>

        {/* Summary */}
        <div className="mb-6 p-4 bg-slate-50 rounded-lg">
          <p className="text-sm text-slate-700">{data.summary}</p>
        </div>

        {/* Analysis Details */}
        <div className="space-y-4">
          {/* HTTPS Analysis */}
          <div className="flex items-start space-x-3 p-4 border border-slate-200 rounded-lg">
            <div className="flex-shrink-0 mt-0.5">
              {getStatusIcon(data.httpsAnalysis.status)}
            </div>
            <div className="flex-1">
              <div className="flex items-center space-x-2 mb-1">
                <Shield className="w-4 h-4 text-slate-500" />
                <span className="font-medium text-slate-900">HTTPS Security</span>
                <Badge variant={data.httpsAnalysis.status === 'Pass' ? 'default' : 'destructive'}>
                  {data.httpsAnalysis.status}
                </Badge>
              </div>
              <p className="text-sm text-slate-600 mb-2">{data.httpsAnalysis.message}</p>
              {data.httpsAnalysis.recommendation && (
                <p className="text-xs text-slate-500 bg-slate-100 p-2 rounded">
                  <strong>Recommendation:</strong> {data.httpsAnalysis.recommendation}
                </p>
              )}
            </div>
          </div>

          {/* Robots.txt Analysis */}
          <div className="flex items-start space-x-3 p-4 border border-slate-200 rounded-lg">
            <div className="flex-shrink-0 mt-0.5">
              {getStatusIcon(data.robotsAnalysis.status)}
            </div>
            <div className="flex-1">
              <div className="flex items-center space-x-2 mb-1">
                <FileText className="w-4 h-4 text-slate-500" />
                <span className="font-medium text-slate-900">Robots.txt</span>
                <Badge variant={data.robotsAnalysis.status === 'Pass' ? 'default' : data.robotsAnalysis.status === 'Warn' ? 'secondary' : 'destructive'}>
                  {data.robotsAnalysis.status}
                </Badge>
              </div>
              <p className="text-sm text-slate-600 mb-2">{data.robotsAnalysis.message}</p>
              
              {/* Direct robots.txt URL */}
              <div className="mb-2">
                <p className="text-xs text-slate-500 mb-1">Robots.txt URL:</p>
                <code className="text-xs bg-slate-100 px-2 py-1 rounded font-mono">
                  <a 
                    href={data.robotsAnalysis.robotsUrl} 
                    target="_blank" 
                    rel="noopener noreferrer"
                    className="text-blue-600 hover:text-blue-800 underline"
                  >
                    {data.robotsAnalysis.robotsUrl}
                  </a>
                </code>
              </div>
              
              {data.robotsAnalysis.blockedGenerativeAgents.length > 0 && (
                <div className="mb-2">
                  <p className="text-xs text-slate-500 mb-1">Blocked AI Agents:</p>
                  <div className="flex flex-wrap gap-1">
                    {data.robotsAnalysis.blockedGenerativeAgents.map((agent, index) => (
                      <Badge key={index} variant="outline" className="text-xs">
                        {agent}
                      </Badge>
                    ))}
                  </div>
                </div>
              )}
              
              {data.robotsAnalysis.recommendation && (
                <p className="text-xs text-slate-500 bg-slate-100 p-2 rounded">
                  <strong>Recommendation:</strong> {data.robotsAnalysis.recommendation}
                </p>
              )}
            </div>
          </div>

          {/* Sitemap Analysis */}
          <div className="flex items-start space-x-3 p-4 border border-slate-200 rounded-lg">
            <div className="flex-shrink-0 mt-0.5">
              {getStatusIcon(data.sitemapAnalysis.status)}
            </div>
            <div className="flex-1">
              <div className="flex items-center space-x-2 mb-1">
                <Map className="w-4 h-4 text-slate-500" />
                <span className="font-medium text-slate-900">XML Sitemap</span>
                <Badge variant={data.sitemapAnalysis.status === 'Pass' ? 'default' : 'destructive'}>
                  {data.sitemapAnalysis.status}
                </Badge>
              </div>
              <p className="text-sm text-slate-600 mb-2">{data.sitemapAnalysis.message}</p>
              
              {data.sitemapAnalysis.sitemapUrl && (
                <div className="mb-2">
                  <p className="text-xs text-slate-500 mb-1">Sitemap URL:</p>
                  <code className="text-xs bg-slate-100 px-2 py-1 rounded font-mono">
                    {data.sitemapAnalysis.sitemapUrl}
                  </code>
                </div>
              )}
              
              {data.sitemapAnalysis.recommendation && (
                <p className="text-xs text-slate-500 bg-slate-100 p-2 rounded">
                  <strong>Recommendation:</strong> {data.sitemapAnalysis.recommendation}
                </p>
              )}
            </div>
          </div>

          {/* Schema Analysis */}
          <div className="flex items-start space-x-3 p-4 border border-slate-200 rounded-lg">
            <div className="flex-shrink-0 mt-0.5">
              {getStatusIcon(data.schemaAnalysis.status)}
            </div>
            <div className="flex-1">
              <div className="flex items-center space-x-2 mb-1">
                <Code2 className="w-4 h-4 text-slate-500" />
                <span className="font-medium text-slate-900">Schema Markup</span>
                <Badge variant={data.schemaAnalysis.status === 'Pass' ? 'default' : data.schemaAnalysis.status === 'Warn' ? 'secondary' : 'destructive'}>
                  {data.schemaAnalysis.status}
                </Badge>
              </div>
              <p className="text-sm text-slate-600 mb-2">{data.schemaAnalysis.message}</p>
              
              {data.schemaAnalysis.detectedSchemas.length > 0 && (
                <div className="mb-2">
                  <p className="text-xs text-slate-500 mb-1">Detected Schema Types:</p>
                  <div className="flex flex-wrap gap-1">
                    {data.schemaAnalysis.detectedSchemas.map((schema, index) => (
                      <Badge 
                        key={index} 
                        variant={schema.isValid ? "default" : "destructive"}
                        className="text-xs"
                      >
                        {schema.type} {!schema.isValid && '(Invalid)'}
                      </Badge>
                    ))}
                  </div>
                </div>
              )}
              
              {data.schemaAnalysis.recommendation && (
                <p className="text-xs text-slate-500 bg-slate-100 p-2 rounded">
                  <strong>Recommendation:</strong> {data.schemaAnalysis.recommendation}
                </p>
              )}
            </div>
          </div>
        </div>
      </CardContent>
    </Card>
  );
}