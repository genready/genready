import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { 
  CheckCircle, 
  AlertTriangle, 
  AlertCircle,
  Code,
  ExternalLink
} from "lucide-react";
import { Link } from "wouter";
import { 
  getSimplifiedAnalysis, 
  type DetectedSchema,
  type HealthCheck,
  type HeroEntity,
  type GapCheck
} from "@/lib/schema-utils";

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

function TrafficLightHealthCheck({ healthCheck }: { healthCheck: HealthCheck }) {
  return (
    <div className={`p-6 rounded-xl border-2 ${healthCheck.bgColor} ${healthCheck.borderColor}`}>
      <div className="flex items-center gap-4">
        <div className="text-5xl">{healthCheck.emoji}</div>
        <div className="flex-1">
          <div className="flex items-center gap-2 mb-1">
            {healthCheck.status === 'critical' && (
              <Badge variant="destructive" className="text-sm font-medium">
                Critical Error
              </Badge>
            )}
            {healthCheck.status === 'needs-work' && (
              <Badge className="bg-amber-500 hover:bg-amber-600 text-sm font-medium">
                Needs Work
              </Badge>
            )}
            {healthCheck.status === 'healthy' && (
              <Badge className="bg-emerald-500 hover:bg-emerald-600 text-sm font-medium">
                Healthy
              </Badge>
            )}
          </div>
          <p className={`text-lg font-semibold ${healthCheck.color}`}>
            {healthCheck.statusText}
          </p>
          <p className="text-sm text-slate-500 mt-1">
            {healthCheck.status === 'critical' && 'Syntax is broken — Google cannot read this schema.'}
            {healthCheck.status === 'needs-work' && !healthCheck.isValid && (
              <>
                Add schema markup to help search engines understand your content.{' '}
                <Link href="/help/schema-markup-guide" className="text-primary hover:underline inline-flex items-center gap-1">
                  Learn how <ExternalLink className="w-3 h-3" />
                </Link>
              </>
            )}
            {healthCheck.status === 'needs-work' && healthCheck.isValid && 'Valid code, but missing the main entity or critical fields.'}
            {healthCheck.status === 'healthy' && 'Valid code with main entity found and no critical errors.'}
          </p>
        </div>
      </div>
    </div>
  );
}

function MainEntityDisplay({ heroEntity }: { heroEntity: HeroEntity | null }) {
  if (!heroEntity) {
    return (
      <div className="p-6 bg-slate-50 rounded-xl border border-slate-200">
        <div className="flex items-center gap-4">
          <div className="w-16 h-16 rounded-xl bg-slate-200 flex items-center justify-center">
            <Code className="w-8 h-8 text-slate-400" />
          </div>
          <div>
            <p className="text-sm text-slate-500 mb-1">Main Entity</p>
            <p className="text-lg font-semibold text-slate-600">
              Unable to determine page type
            </p>
          </div>
        </div>
      </div>
    );
  }

  const IconComponent = heroEntity.icon;
  const bgColor = heroEntity.found ? 'bg-primary/10' : 'bg-slate-100';
  const iconColor = heroEntity.found ? 'text-primary' : 'text-slate-400';
  const borderColor = heroEntity.found ? 'border-primary/20' : 'border-slate-200';

  return (
    <div className={`p-6 rounded-xl border-2 ${borderColor} ${heroEntity.found ? 'bg-blue-50/50' : 'bg-slate-50'}`}>
      <div className="flex items-center gap-4">
        <div className={`w-16 h-16 rounded-xl ${bgColor} flex items-center justify-center`}>
          <IconComponent className={`w-8 h-8 ${iconColor}`} />
        </div>
        <div className="flex-1">
          <p className="text-sm text-slate-500 mb-1">Main Entity</p>
          <p className="text-xl font-bold text-slate-900">
            {heroEntity.displayName}
          </p>
          <p className={`text-sm mt-1 ${heroEntity.found ? 'text-emerald-600' : 'text-amber-600'}`}>
            {heroEntity.statusText}
          </p>
        </div>
        {heroEntity.found ? (
          <CheckCircle className="w-6 h-6 text-emerald-500" />
        ) : (
          <AlertTriangle className="w-6 h-6 text-amber-500" />
        )}
      </div>
    </div>
  );
}

function ActionPlan({ gapCheck }: { gapCheck: GapCheck }) {
  const bgColor = gapCheck.matches ? 'bg-emerald-50' : 'bg-red-50';
  const borderColor = gapCheck.matches ? 'border-emerald-200' : 'border-red-200';
  const textColor = gapCheck.matches ? 'text-emerald-700' : 'text-red-700';

  return (
    <div className={`p-5 rounded-xl border-2 ${bgColor} ${borderColor}`}>
      <div className="flex items-start gap-3">
        <span className="text-2xl">{gapCheck.icon}</span>
        <div className="flex-1">
          <p className="text-sm text-slate-500 mb-1 font-medium">Action Plan</p>
          <p className={`text-base font-semibold ${textColor}`}>
            {gapCheck.message}
          </p>
        </div>
      </div>
    </div>
  );
}

export function EnhancedSchemaAnalysis({ data }: EnhancedSchemaAnalysisProps) {
  if (!data) return null;
  
  const likelyPageType = data.likelyPageType || 'Unknown';
  const detectedSchemas = data.detectedSchemas || [];
  
  const { healthCheck, heroEntity, gapCheck } = getSimplifiedAnalysis(
    detectedSchemas,
    likelyPageType
  );

  return (
    <Card className="border-0 shadow-lg shadow-slate-200/50 rounded-2xl overflow-hidden">
      <CardContent className="p-6 sm:p-8">
        <div className="flex items-center gap-3 mb-6">
          <Code className="w-6 h-6 text-primary" />
          <div>
            <h3 className="text-lg sm:text-xl font-semibold text-slate-900">
              Schema Health Check
            </h3>
            <p className="text-sm text-slate-500">Structured Data Analysis</p>
          </div>
        </div>

        <div className="space-y-4">
          <TrafficLightHealthCheck healthCheck={healthCheck} />
          
          <MainEntityDisplay heroEntity={heroEntity} />
          
          <ActionPlan gapCheck={gapCheck} />
        </div>

        {detectedSchemas.length === 0 && (
          <div className="mt-6 p-6 bg-slate-50 rounded-xl text-center border border-slate-200">
            <AlertCircle className="w-10 h-10 text-slate-400 mx-auto mb-3" />
            <p className="text-slate-600 font-medium">No schema markup detected on this page.</p>
            <p className="text-sm text-slate-500 mt-1">
              Adding structured data can improve search visibility and enable rich results.
            </p>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
