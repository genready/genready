import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import { CircularProgress } from "@/components/ui/circular-progress";
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";
import {
  CheckCircle,
  AlertTriangle,
  AlertCircle,
  Info,
  Code,
  FileSearch,
  Zap,
  Link2,
  Star,
  Target,
} from "lucide-react";

interface DetectedSchema {
  type?: string;
  format?: 'json-ld' | 'microdata' | 'rdfa';
  isValidSyntax?: boolean;
  matchesPageType?: boolean;
  isMismatchedType?: boolean;
  properties?: string[];
  missingRequired?: string[];
  missingRecommended?: string[];
  hasEntityLinking?: boolean;
  entityLinkingDetails?: {
    hasId?: boolean;
    hasSameAs?: boolean;
    hasNestedEntities?: boolean;
  };
  schemaScore?: number;
  errors?: string[];
  warnings?: string[];
}

interface SchemaScoreBreakdown {
  syntaxScore: number;
  typeMatchScore: number;
  completenessScore: number;
  highValueFeaturesScore: number;
  entityLinkingScore: number;
  richResultEligibilityScore: number;
  penalties: {
    mismatchPenalty: number;
    criticalMissingPenalty: number;
  };
  totalScore: number;
}

interface SchemaRecommendation {
  priority?: 'critical' | 'important' | 'nice-to-have';
  category?: string;
  field?: string;
  message?: string;
  example?: string;
  impact?: string;
}

interface EnhancedSchemaAnalysisData {
  likelyPageType: string;
  pageTypeConfidence: number;
  pageTypeReasoning: string;
  detectedSchemas: DetectedSchema[];
  overallScore: number;
  scoreBreakdown: SchemaScoreBreakdown;
  recommendations: SchemaRecommendation[];
  summary: string;
  richResultEligibility: {
    eligible: boolean;
    eligibleTypes: string[];
    missingForEligibility: string[];
  };
}

interface EnhancedSchemaAnalysisProps {
  data: EnhancedSchemaAnalysisData;
}

function getScoreColor(score: number): string {
  if (score >= 80) return "text-emerald-600";
  if (score >= 60) return "text-blue-600";
  if (score >= 40) return "text-amber-600";
  return "text-red-600";
}

function getScoreBgColor(score: number): string {
  if (score >= 80) return "bg-emerald-500";
  if (score >= 60) return "bg-blue-500";
  if (score >= 40) return "bg-amber-500";
  return "bg-red-500";
}

function getPriorityBadge(priority: 'critical' | 'important' | 'nice-to-have') {
  switch (priority) {
    case 'critical':
      return <Badge variant="destructive" className="text-xs">Critical</Badge>;
    case 'important':
      return <Badge variant="default" className="bg-amber-500 text-xs">Important</Badge>;
    case 'nice-to-have':
      return <Badge variant="secondary" className="text-xs">Nice to have</Badge>;
  }
}

function getPriorityIcon(priority: 'critical' | 'important' | 'nice-to-have') {
  switch (priority) {
    case 'critical':
      return <AlertCircle className="w-4 h-4 text-red-500" />;
    case 'important':
      return <AlertTriangle className="w-4 h-4 text-amber-500" />;
    case 'nice-to-have':
      return <Info className="w-4 h-4 text-blue-500" />;
  }
}

export function EnhancedSchemaAnalysis({ data }: EnhancedSchemaAnalysisProps) {
  if (!data) return null;
  
  const likelyPageType = data.likelyPageType || 'Unknown';
  const pageTypeConfidence = data.pageTypeConfidence ?? 0;
  const pageTypeReasoning = data.pageTypeReasoning || 'Page type could not be determined.';
  const detectedSchemas = data.detectedSchemas || [];
  const overallScore = data.overallScore ?? 0;
  const scoreBreakdown = data.scoreBreakdown || {
    syntaxScore: 0,
    typeMatchScore: 0,
    completenessScore: 0,
    highValueFeaturesScore: 0,
    entityLinkingScore: 0,
    richResultEligibilityScore: 0,
    penalties: { mismatchPenalty: 0, criticalMissingPenalty: 0 },
    totalScore: 0
  };
  const recommendations = data.recommendations || [];
  const summary = data.summary || 'No schema analysis summary available.';
  const richResultEligibility = data.richResultEligibility || {
    eligible: false,
    eligibleTypes: [],
    missingForEligibility: []
  };

  const criticalCount = recommendations.filter(r => r.priority === 'critical').length;
  const importantCount = recommendations.filter(r => r.priority === 'important').length;
  const niceToHaveCount = recommendations.filter(r => r.priority === 'nice-to-have').length;

  return (
    <Card className="border-0 shadow-lg shadow-slate-200/50 rounded-2xl overflow-hidden">
      <CardContent className="p-6 sm:p-8 md:p-10">
        <div className="flex items-center gap-3 mb-6 sm:mb-8">
          <CircularProgress
            value={overallScore}
            label=""
            color={overallScore >= 70 ? "emerald" : overallScore >= 50 ? "amber" : "red"}
            size="sm"
          />
          <div>
            <h3 className="text-lg sm:text-xl font-semibold text-slate-900">
              Schema Markup Analysis
            </h3>
            <p className="text-sm text-slate-500">Rich Result Eligibility & Structured Data</p>
          </div>
        </div>

        <div className="mb-6 p-4 bg-slate-50 rounded-lg">
          <div className="flex items-start gap-3">
            <FileSearch className="w-5 h-5 text-primary mt-0.5" />
            <div className="flex-1">
              <div className="flex items-center gap-2 mb-1">
                <span className="text-sm font-medium text-slate-900">Detected Page Type:</span>
                <Badge variant="outline" className="font-mono">{likelyPageType}</Badge>
                <span className="text-xs text-slate-500">
                  ({Math.round(pageTypeConfidence * 100)}% confidence)
                </span>
              </div>
              <p className="text-sm text-slate-600">{pageTypeReasoning}</p>
            </div>
          </div>
        </div>

        <div className="mb-6 p-4 bg-blue-50 rounded-lg border border-blue-200">
          <p className="text-sm text-slate-700">{summary}</p>
        </div>

        <div className={`mb-6 p-4 rounded-lg border ${richResultEligibility.eligible ? 'bg-emerald-50 border-emerald-200' : 'bg-amber-50 border-amber-200'}`}>
          <div className="flex items-center gap-2 mb-2">
            {richResultEligibility.eligible ? (
              <CheckCircle className="w-5 h-5 text-emerald-600" />
            ) : (
              <AlertTriangle className="w-5 h-5 text-amber-600" />
            )}
            <span className="font-medium text-slate-900">
              {richResultEligibility.eligible ? 'Eligible for Rich Results' : 'Not Yet Eligible for Rich Results'}
            </span>
          </div>
          {richResultEligibility.eligible && richResultEligibility.eligibleTypes.length > 0 && (
            <div className="flex flex-wrap gap-2 mt-2">
              {richResultEligibility.eligibleTypes.map((type, i) => (
                <Badge key={i} variant="default" className="bg-emerald-600">{type}</Badge>
              ))}
            </div>
          )}
          {!richResultEligibility.eligible && richResultEligibility.missingForEligibility.length > 0 && (
            <div className="mt-2">
              <p className="text-xs text-slate-600 mb-1">Missing for eligibility:</p>
              <div className="flex flex-wrap gap-1">
                {richResultEligibility.missingForEligibility.slice(0, 5).map((field, i) => (
                  <Badge key={i} variant="outline" className="text-xs font-mono">{field}</Badge>
                ))}
                {richResultEligibility.missingForEligibility.length > 5 && (
                  <Badge variant="outline" className="text-xs">+{richResultEligibility.missingForEligibility.length - 5} more</Badge>
                )}
              </div>
            </div>
          )}
        </div>

        <div className="mb-6">
          <h4 className="text-sm font-semibold text-slate-900 mb-3 flex items-center gap-2">
            <Target className="w-4 h-4" />
            Score Breakdown (0-100)
          </h4>
          <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
            {[
              { label: 'Syntax', value: scoreBreakdown.syntaxScore, max: 10 },
              { label: 'Type Match', value: scoreBreakdown.typeMatchScore, max: 20 },
              { label: 'Completeness', value: scoreBreakdown.completenessScore, max: 30 },
              { label: 'High-Value Features', value: scoreBreakdown.highValueFeaturesScore, max: 20 },
              { label: 'Entity Linking', value: scoreBreakdown.entityLinkingScore, max: 10 },
              { label: 'Rich Result Fields', value: scoreBreakdown.richResultEligibilityScore, max: 10 },
            ].map((item, i) => (
              <div key={i} className="p-3 bg-slate-50 rounded-lg">
                <div className="flex items-center justify-between mb-1">
                  <span className="text-xs text-slate-600">{item.label}</span>
                  <span className={`text-xs font-semibold ${getScoreColor((item.value / item.max) * 100)}`}>
                    {item.value}/{item.max}
                  </span>
                </div>
                <Progress value={(item.value / item.max) * 100} className="h-1.5" />
              </div>
            ))}
          </div>
          {((scoreBreakdown.penalties?.mismatchPenalty || 0) > 0 || (scoreBreakdown.penalties?.criticalMissingPenalty || 0) > 0) && (
            <div className="mt-3 p-2 bg-red-50 rounded-lg border border-red-200">
              <p className="text-xs text-red-700 flex items-center gap-1">
                <AlertCircle className="w-3 h-3" />
                Penalties applied: 
                {(scoreBreakdown.penalties?.mismatchPenalty || 0) > 0 && ` Type mismatch (-${scoreBreakdown.penalties?.mismatchPenalty})`}
                {(scoreBreakdown.penalties?.criticalMissingPenalty || 0) > 0 && ` Missing critical fields (-${scoreBreakdown.penalties?.criticalMissingPenalty})`}
              </p>
            </div>
          )}
        </div>

        {detectedSchemas.length > 0 && (
          <div className="mb-6">
            <h4 className="text-sm font-semibold text-slate-900 mb-3 flex items-center gap-2">
              <Code className="w-4 h-4" />
              Detected Schemas ({detectedSchemas.length})
            </h4>
            <Accordion type="single" collapsible className="w-full">
              {detectedSchemas.map((schema, i) => (
                <AccordionItem key={i} value={`schema-${i}`} className="border rounded-lg mb-2">
                  <AccordionTrigger className="px-4 py-3 hover:no-underline">
                    <div className="flex items-center gap-3">
                      <Badge variant="outline" className="font-mono">{schema.type || 'Unknown'}</Badge>
                      <Badge variant="secondary" className="text-xs uppercase">{schema.format || 'unknown'}</Badge>
                      <div className={`w-2 h-2 rounded-full ${schema.isValidSyntax ? 'bg-emerald-500' : 'bg-red-500'}`} />
                      <span className={`text-xs font-medium ${getScoreColor(schema.schemaScore ?? 0)}`}>
                        Score: {schema.schemaScore ?? 0}/100
                      </span>
                    </div>
                  </AccordionTrigger>
                  <AccordionContent className="px-4 pb-4">
                    <div className="space-y-3">
                      <div className="flex flex-wrap gap-2">
                        {schema.isValidSyntax ? (
                          <Badge variant="default" className="bg-emerald-600 text-xs">Valid Syntax</Badge>
                        ) : (
                          <Badge variant="destructive" className="text-xs">Syntax Errors</Badge>
                        )}
                        {schema.matchesPageType && (
                          <Badge variant="default" className="bg-emerald-600 text-xs">Matches Page Type</Badge>
                        )}
                        {schema.isMismatchedType && (
                          <Badge variant="destructive" className="text-xs">Type Mismatch</Badge>
                        )}
                        {schema.hasEntityLinking && (
                          <Badge variant="default" className="bg-blue-600 text-xs">Has Entity Linking</Badge>
                        )}
                      </div>
                      
                      {(schema.properties?.length || 0) > 0 && (
                        <div>
                          <p className="text-xs text-slate-600 mb-1">Properties ({schema.properties?.length || 0}):</p>
                          <div className="flex flex-wrap gap-1">
                            {(schema.properties || []).slice(0, 10).map((prop, j) => (
                              <Badge key={j} variant="outline" className="text-xs font-mono">{prop}</Badge>
                            ))}
                            {(schema.properties?.length || 0) > 10 && (
                              <Badge variant="outline" className="text-xs">+{(schema.properties?.length || 0) - 10} more</Badge>
                            )}
                          </div>
                        </div>
                      )}
                      
                      {(schema.missingRequired?.length || 0) > 0 && (
                        <div>
                          <p className="text-xs text-red-600 mb-1 flex items-center gap-1">
                            <AlertCircle className="w-3 h-3" />
                            Missing Required ({schema.missingRequired?.length || 0}):
                          </p>
                          <div className="flex flex-wrap gap-1">
                            {(schema.missingRequired || []).map((field, j) => (
                              <Badge key={j} variant="destructive" className="text-xs font-mono">{field}</Badge>
                            ))}
                          </div>
                        </div>
                      )}
                      
                      {(schema.errors?.length || 0) > 0 && (
                        <div className="p-2 bg-red-50 rounded border border-red-200">
                          {(schema.errors || []).map((error, j) => (
                            <p key={j} className="text-xs text-red-700">{error}</p>
                          ))}
                        </div>
                      )}
                    </div>
                  </AccordionContent>
                </AccordionItem>
              ))}
            </Accordion>
          </div>
        )}

        {recommendations.length > 0 && (
          <div>
            <h4 className="text-sm font-semibold text-slate-900 mb-3 flex items-center gap-2">
              <Zap className="w-4 h-4" />
              Recommendations
              <span className="text-xs font-normal text-slate-500">
                ({criticalCount} critical, {importantCount} important, {niceToHaveCount} nice-to-have)
              </span>
            </h4>
            <div className="space-y-2">
              {recommendations.map((rec, i) => (
                <div 
                  key={i} 
                  className={`p-3 rounded-lg border ${
                    rec.priority === 'critical' 
                      ? 'bg-red-50 border-red-200' 
                      : rec.priority === 'important'
                        ? 'bg-amber-50 border-amber-200'
                        : 'bg-slate-50 border-slate-200'
                  }`}
                >
                  <div className="flex items-start gap-2">
                    {getPriorityIcon(rec.priority || 'nice-to-have')}
                    <div className="flex-1">
                      <div className="flex items-center gap-2 mb-1">
                        {getPriorityBadge(rec.priority || 'nice-to-have')}
                        {rec.field && (
                          <Badge variant="outline" className="text-xs font-mono">{rec.field}</Badge>
                        )}
                      </div>
                      <p className="text-sm text-slate-700">{rec.message || 'No details available.'}</p>
                      {rec.impact && <p className="text-xs text-slate-500 mt-1">{rec.impact}</p>}
                      {rec.example && (
                        <div className="mt-2 p-2 bg-slate-900 rounded text-xs font-mono text-slate-100 overflow-x-auto">
                          {rec.example}
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {detectedSchemas.length === 0 && (
          <div className="p-6 bg-slate-50 rounded-lg text-center">
            <Code className="w-8 h-8 text-slate-400 mx-auto mb-2" />
            <p className="text-slate-600">No schema markup detected on this page.</p>
            <p className="text-sm text-slate-500 mt-1">
              Adding structured data can improve search visibility and enable rich results.
            </p>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
