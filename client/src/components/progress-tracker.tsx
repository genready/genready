import { Card, CardContent } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { CheckCircle, Loader2, Brain } from "lucide-react";
import type { AnalysisReport } from "@shared/schema";

interface ProgressTrackerProps {
  report: AnalysisReport;
}

export function ProgressTracker({ report }: ProgressTrackerProps) {
  const getProgressData = () => {
    switch (report.status) {
      case "processing":
        return { percentage: 25, currentStep: "processing" };
      case "analyzing_ai":
        return { percentage: 70, currentStep: "analyzing_ai" };
      case "complete":
        return { percentage: 100, currentStep: "complete" };
      default:
        return { percentage: 0, currentStep: "processing" };
    }
  };

  const { percentage, currentStep } = getProgressData();

  return (
    <div className="max-w-4xl mx-auto space-y-8">
      <Card>
        <CardContent className="p-8">
          <div className="space-y-6">
            {/* Progress Bar */}
            <div>
              <div className="flex items-center justify-between mb-2">
                <span className="text-sm font-medium text-slate-700">Analysis Progress</span>
                <span className="text-sm text-slate-500">{percentage}%</span>
              </div>
              <Progress value={percentage} className="h-2" />
            </div>

            {/* Processing Steps */}
            <div className="space-y-4">
              {/* URL Validation */}
              <div className="flex items-center space-x-3">
                <div className="w-6 h-6 bg-emerald-500 rounded-full flex items-center justify-center">
                  <CheckCircle className="w-4 h-4 text-white" />
                </div>
                <div className="flex-1">
                  <p className="font-medium text-slate-900">URL Validation</p>
                  <p className="text-sm text-slate-500">Verified website accessibility and structure</p>
                </div>
                <span className="text-xs text-emerald-600 font-medium">Complete</span>
              </div>

              {/* Deterministic Analysis */}
              <div className="flex items-center space-x-3">
                <div className={`w-6 h-6 rounded-full flex items-center justify-center ${
                  currentStep === "processing" 
                    ? "bg-primary text-white" 
                    : currentStep === "analyzing_ai" || currentStep === "complete"
                    ? "bg-emerald-500 text-white"
                    : "bg-slate-300 text-slate-500"
                }`}>
                  {currentStep === "processing" ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : currentStep === "analyzing_ai" || currentStep === "complete" ? (
                    <CheckCircle className="w-4 h-4" />
                  ) : (
                    <div className="w-2 h-2 bg-slate-500 rounded-full" />
                  )}
                </div>
                <div className="flex-1">
                  <p className="font-medium text-slate-900">Deterministic Analysis</p>
                  <p className="text-sm text-slate-500">Parsing technical signals and structure</p>
                </div>
                <span className={`text-xs font-medium ${
                  currentStep === "processing" 
                    ? "text-primary" 
                    : currentStep === "analyzing_ai" || currentStep === "complete"
                    ? "text-emerald-600"
                    : "text-slate-400"
                }`}>
                  {currentStep === "processing" 
                    ? "Processing" 
                    : currentStep === "analyzing_ai" || currentStep === "complete"
                    ? "Complete"
                    : "Pending"
                  }
                </span>
              </div>

              {/* AI Analysis */}
              <div className="flex items-center space-x-3">
                <div className={`w-6 h-6 rounded-full flex items-center justify-center ${
                  currentStep === "analyzing_ai" 
                    ? "bg-violet-500 text-white" 
                    : currentStep === "complete"
                    ? "bg-emerald-500 text-white"
                    : "bg-slate-300 text-slate-500"
                }`}>
                  {currentStep === "analyzing_ai" ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : currentStep === "complete" ? (
                    <CheckCircle className="w-4 h-4" />
                  ) : (
                    <Brain className="w-4 h-4" />
                  )}
                </div>
                <div className="flex-1">
                  <p className={`font-medium ${
                    currentStep === "analyzing_ai" || currentStep === "complete"
                      ? "text-slate-900"
                      : "text-slate-500"
                  }`}>
                    AI Analysis
                  </p>
                  <p className={`text-sm ${
                    currentStep === "analyzing_ai" || currentStep === "complete"
                      ? "text-slate-500"
                      : "text-slate-400"
                  }`}>
                    Content quality and optimization assessment
                  </p>
                </div>
                <span className={`text-xs font-medium ${
                  currentStep === "analyzing_ai" 
                    ? "text-violet-600" 
                    : currentStep === "complete"
                    ? "text-emerald-600"
                    : "text-slate-400"
                }`}>
                  {currentStep === "analyzing_ai" 
                    ? "Processing" 
                    : currentStep === "complete"
                    ? "Complete"
                    : "Pending"
                  }
                </span>
              </div>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Initial Results */}
      {report.deterministicData && (
        <Card>
          <CardContent className="p-8">
            <h3 className="text-lg font-semibold text-slate-900 mb-6">Initial Technical Analysis</h3>
            
            <div className="grid md:grid-cols-2 lg:grid-cols-4 gap-6 mb-8">
              <div className="text-center p-4 bg-slate-50 rounded-lg">
                <div className="text-2xl font-bold text-emerald-600 mb-1">
                  {(report.deterministicData as any)?.technical_trust_signals?.https_enabled ? "HTTPS" : "HTTP"}
                </div>
                <div className="text-sm text-slate-600">Security</div>
                <div className="w-full bg-emerald-200 rounded-full h-1 mt-2">
                  <div 
                    className="bg-emerald-500 h-1 rounded-full" 
                    style={{ width: (report.deterministicData as any)?.technical_trust_signals?.https_enabled ? "100%" : "0%" }}
                  ></div>
                </div>
              </div>
              
              <div className="text-center p-4 bg-slate-50 rounded-lg">
                <div className="text-2xl font-bold text-primary mb-1">
                  {((report.deterministicData as any)?.readability_metrics?.flesch_reading_ease || 0).toFixed(1)}
                </div>
                <div className="text-sm text-slate-600">Readability Score</div>
                <div className="w-full bg-primary-200 rounded-full h-1 mt-2">
                  <div 
                    className="bg-primary h-1 rounded-full" 
                    style={{ width: `${Math.min(100, ((report.deterministicData as any)?.readability_metrics?.flesch_reading_ease || 0))}%` }}
                  ></div>
                </div>
              </div>
              
              <div className="text-center p-4 bg-slate-50 rounded-lg">
                <div className="text-2xl font-bold text-violet-600 mb-1">
                  {(report.deterministicData as any)?.schema_analysis?.schema_types_found?.length || 0}
                </div>
                <div className="text-sm text-slate-600">Schema Elements</div>
                <div className="w-full bg-violet-200 rounded-full h-1 mt-2">
                  <div 
                    className="bg-violet-500 h-1 rounded-full" 
                    style={{ width: `${Math.min(100, ((report.deterministicData as any)?.schema_analysis?.schema_types_found?.length || 0) * 10)}%` }}
                  ></div>
                </div>
              </div>
              
              <div className="text-center p-4 bg-slate-50 rounded-lg">
                <div className="text-2xl font-bold text-amber-600 mb-1">
                  {(report.deterministicData as any)?.structural_analysis?.heading_structure?.proper_hierarchy ? "✓" : "✗"}
                </div>
                <div className="text-sm text-slate-600">Heading Structure</div>
                <div className="w-full bg-amber-200 rounded-full h-1 mt-2">
                  <div 
                    className="bg-amber-500 h-1 rounded-full" 
                    style={{ width: (report.deterministicData as any)?.structural_analysis?.heading_structure?.proper_hierarchy ? "90%" : "30%" }}
                  ></div>
                </div>
              </div>
            </div>

            {/* Skeleton Loaders for AI Section */}
            {currentStep !== "complete" && (
              <div className="border-t border-slate-200 pt-8">
                <h4 className="text-md font-semibold text-slate-700 mb-4">AI Analysis (Processing...)</h4>
                <div className="space-y-4">
                  <div className="animate-pulse">
                    <div className="h-4 bg-slate-200 rounded w-3/4 mb-2"></div>
                    <div className="h-3 bg-slate-200 rounded w-1/2"></div>
                  </div>
                  <div className="animate-pulse">
                    <div className="h-4 bg-slate-200 rounded w-2/3 mb-2"></div>
                    <div className="h-3 bg-slate-200 rounded w-3/5"></div>
                  </div>
                  <div className="animate-pulse">
                    <div className="h-4 bg-slate-200 rounded w-4/5 mb-2"></div>
                    <div className="h-3 bg-slate-200 rounded w-1/3"></div>
                  </div>
                </div>
              </div>
            )}
          </CardContent>
        </Card>
      )}
    </div>
  );
}
