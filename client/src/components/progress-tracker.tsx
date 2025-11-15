import { Card, CardContent } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { LoginButtons } from "@/components/login-buttons";
import { CheckCircle, Loader2, Brain } from "lucide-react";
import type { AnalysisReport } from "@shared/schema";
import { useAuth } from "@/hooks/use-auth";

interface ProgressTrackerProps {
  report: AnalysisReport;
}

export function ProgressTracker({ report }: ProgressTrackerProps) {
  const { isAuthenticated } = useAuth();
  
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
      
      {!isAuthenticated && (
        <Card>
          <CardContent className="p-6 text-center">
            <p className="text-sm text-slate-600 mb-4">Sign in to save and manage your analyses</p>
            <LoginButtons />
          </CardContent>
        </Card>
      )}
    </div>
  );
}
