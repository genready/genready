import { Card, CardContent } from "@/components/ui/card";
import { CheckCircle, Loader2, Brain, Globe, Code } from "lucide-react";
import { motion } from "framer-motion";
import type { AnalysisReport } from "@shared/schema";

interface ProgressTrackerProps {
  report: AnalysisReport;
}

const getStepStyles = (stepId: string, isComplete: boolean, isActive: boolean) => {
  if (isComplete) {
    return "bg-emerald-500 shadow-lg shadow-emerald-500/30";
  }
  
  if (isActive) {
    switch (stepId) {
      case "validation":
        return "bg-gradient-to-br from-emerald-400 to-emerald-600 shadow-lg shadow-emerald-500/30";
      case "processing":
        return "bg-gradient-to-br from-blue-400 to-blue-600 shadow-lg shadow-blue-500/30";
      case "analyzing_ai":
        return "bg-gradient-to-br from-violet-400 to-violet-600 shadow-lg shadow-violet-500/30";
      default:
        return "bg-gradient-to-br from-blue-400 to-blue-600 shadow-lg shadow-blue-500/30";
    }
  }
  
  return "bg-slate-100 border-2 border-slate-200";
};

export function ProgressTracker({ report }: ProgressTrackerProps) {
  const getProgressData = () => {
    switch (report.status) {
      case "processing":
        return { percentage: 33, currentStep: "processing", stepIndex: 1 };
      case "analyzing_ai":
        return { percentage: 66, currentStep: "analyzing_ai", stepIndex: 2 };
      case "complete":
        return { percentage: 100, currentStep: "complete", stepIndex: 3 };
      default:
        return { percentage: 33, currentStep: "processing", stepIndex: 1 };
    }
  };

  const { percentage, currentStep, stepIndex } = getProgressData();

  const steps = [
    {
      id: "validation",
      title: "URL Validation",
      description: "Verified website accessibility and structure",
      icon: Globe,
      isComplete: true,
      isActive: false,
    },
    {
      id: "processing",
      title: "Deterministic Analysis",
      description: "Parsing technical signals and structure",
      icon: Code,
      isComplete: stepIndex > 1,
      isActive: currentStep === "processing",
    },
    {
      id: "analyzing_ai",
      title: "AI Analysis",
      description: "Content quality and optimization assessment",
      icon: Brain,
      isComplete: stepIndex > 2,
      isActive: currentStep === "analyzing_ai",
    },
  ];

  return (
    <div className="max-w-2xl mx-auto">
      <Card className="overflow-hidden border-0 shadow-xl shadow-slate-200/50 bg-white rounded-2xl">
        <CardContent className="p-8 md:p-10">
          <div className="text-center mb-10">
            <motion.div
              initial={{ opacity: 0, scale: 0.9 }}
              animate={{ opacity: 1, scale: 1 }}
              transition={{ duration: 0.5 }}
              className="inline-flex items-center justify-center w-16 h-16 rounded-full bg-gradient-to-br from-blue-500 to-violet-600 mb-4 shadow-lg shadow-blue-500/30"
            >
              <Loader2 className="w-8 h-8 text-white animate-spin" />
            </motion.div>
            <h2 className="text-xl font-semibold text-slate-900 mb-1">
              Analyzing Your Website
            </h2>
            <p className="text-slate-500 text-sm">{percentage}% complete</p>
          </div>

          <div className="relative">
            {steps.map((step, index) => {
              const Icon = step.icon;
              const isLast = index === steps.length - 1;
              const stepStyles = getStepStyles(step.id, step.isComplete, step.isActive);

              return (
                <div key={step.id} className="relative">
                  <div className="flex items-start gap-5">
                    <div className="relative flex flex-col items-center">
                      <motion.div
                        initial={{ scale: 0.8, opacity: 0 }}
                        animate={{ scale: 1, opacity: 1 }}
                        transition={{ delay: index * 0.15, duration: 0.3 }}
                        className={`relative z-10 w-12 h-12 rounded-xl flex items-center justify-center transition-all duration-500 ease-out ${stepStyles}`}
                      >
                        {step.isComplete ? (
                          <CheckCircle className="w-6 h-6 text-white" />
                        ) : step.isActive ? (
                          <Loader2 className="w-6 h-6 text-white animate-spin" />
                        ) : (
                          <Icon className="w-5 h-5 text-slate-400" />
                        )}

                        {step.isActive && (
                          <motion.div
                            className="absolute inset-0 rounded-xl"
                            animate={{
                              boxShadow: [
                                "0 0 0 0 rgba(99, 102, 241, 0.4)",
                                "0 0 0 12px rgba(99, 102, 241, 0)",
                              ],
                            }}
                            transition={{
                              duration: 1.5,
                              repeat: Infinity,
                              ease: "easeOut",
                            }}
                          />
                        )}
                      </motion.div>

                      {!isLast && (
                        <div className="relative w-0.5 h-16 bg-slate-200 my-2 rounded-full overflow-hidden">
                          <motion.div
                            className="absolute top-0 left-0 w-full bg-gradient-to-b from-emerald-500 to-emerald-400 rounded-full"
                            initial={{ height: 0 }}
                            animate={{
                              height: step.isComplete ? "100%" : step.isActive ? "50%" : "0%",
                            }}
                            transition={{ duration: 0.5, ease: "easeOut" }}
                          />
                        </div>
                      )}
                    </div>

                    <motion.div
                      initial={{ opacity: 0, x: -10 }}
                      animate={{ opacity: 1, x: 0 }}
                      transition={{ delay: index * 0.15 + 0.1, duration: 0.3 }}
                      className="flex-1 pt-2 pb-4"
                    >
                      <div className="flex items-center justify-between mb-1">
                        <h3
                          className={`font-semibold transition-colors duration-300 ${
                            step.isComplete || step.isActive
                              ? "text-slate-900"
                              : "text-slate-400"
                          }`}
                        >
                          {step.title}
                        </h3>
                        <span
                          className={`text-xs font-medium px-2.5 py-1 rounded-full transition-all duration-300 ${
                            step.isComplete
                              ? "bg-emerald-100 text-emerald-700"
                              : step.isActive
                              ? "bg-blue-100 text-blue-700"
                              : "bg-slate-100 text-slate-400"
                          }`}
                        >
                          {step.isComplete
                            ? "Complete"
                            : step.isActive
                            ? "In Progress"
                            : "Pending"}
                        </span>
                      </div>
                      <p
                        className={`text-sm transition-colors duration-300 ${
                          step.isComplete || step.isActive
                            ? "text-slate-500"
                            : "text-slate-400"
                        }`}
                      >
                        {step.description}
                      </p>
                    </motion.div>
                  </div>
                </div>
              );
            })}
          </div>

          <motion.div
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.5, duration: 0.4 }}
            className="mt-8 pt-6 border-t border-slate-100"
          >
            <div className="flex items-center justify-center gap-2 text-sm text-slate-500">
              <div className="w-2 h-2 rounded-full bg-blue-500 animate-pulse" />
              <span>This usually takes 15-30 seconds</span>
            </div>
          </motion.div>
        </CardContent>
      </Card>
    </div>
  );
}
