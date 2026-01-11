import { Card, CardContent } from "@/components/ui/card";
import { CheckCircle, Loader2, Brain, Globe, Code } from "lucide-react";
import { motion, AnimatePresence } from "framer-motion";
import { useState, useEffect, useRef } from "react";
import type { AnalysisReport } from "@shared/schema";

interface ProgressTrackerProps {
  report: AnalysisReport;
}

const processingStatusMessages = [
  "Collecting page structure...",
  "Analyzing meta tags...",
  "Checking header hierarchy...",
  "Scanning for technical issues...",
  "Evaluating page performance...",
  "Parsing link structure...",
];

const aiStatusMessages = [
  "Preparing content analysis...",
  "Evaluating content quality...",
  "Assessing optimization opportunities...",
  "Generating recommendations...",
];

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
  const [elapsedTime, setElapsedTime] = useState(0);
  const [statusMessageIndex, setStatusMessageIndex] = useState(0);
  const startTimeRef = useRef<number | null>(null);
  const previousStepRef = useRef<string | null>(null);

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

  // Reset timer when step changes
  useEffect(() => {
    if (previousStepRef.current !== currentStep) {
      startTimeRef.current = Date.now();
      setElapsedTime(0);
      setStatusMessageIndex(0);
      previousStepRef.current = currentStep;
    }
  }, [currentStep]);

  // Elapsed time counter
  useEffect(() => {
    if (currentStep === "complete") return;
    
    const timer = setInterval(() => {
      if (startTimeRef.current) {
        setElapsedTime(Math.floor((Date.now() - startTimeRef.current) / 1000));
      }
    }, 1000);

    return () => clearInterval(timer);
  }, [currentStep]);

  // Rotating status messages
  useEffect(() => {
    if (currentStep === "complete") return;
    
    const messages = currentStep === "processing" ? processingStatusMessages : aiStatusMessages;
    const messageTimer = setInterval(() => {
      setStatusMessageIndex((prev) => (prev + 1) % messages.length);
    }, 2500);

    return () => clearInterval(messageTimer);
  }, [currentStep]);

  const getCurrentStatusMessage = () => {
    if (currentStep === "processing") {
      return processingStatusMessages[statusMessageIndex % processingStatusMessages.length];
    }
    if (currentStep === "analyzing_ai") {
      return aiStatusMessages[statusMessageIndex % aiStatusMessages.length];
    }
    return "";
  };

  const formatElapsedTime = (seconds: number) => {
    if (seconds < 60) {
      return `${seconds}s`;
    }
    const mins = Math.floor(seconds / 60);
    const secs = seconds % 60;
    return `${mins}m ${secs}s`;
  };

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
                      <div className="min-h-[2.5rem]">
                        {step.isActive ? (
                          <div className="space-y-1">
                            <AnimatePresence mode="wait">
                              <motion.p
                                key={getCurrentStatusMessage()}
                                initial={{ opacity: 0, y: 5 }}
                                animate={{ opacity: 1, y: 0 }}
                                exit={{ opacity: 0, y: -5 }}
                                transition={{ duration: 0.2 }}
                                className="text-sm text-blue-600 font-medium"
                                data-testid="status-current-action"
                              >
                                {getCurrentStatusMessage()}
                              </motion.p>
                            </AnimatePresence>
                            <p className="text-xs text-slate-400" data-testid="text-elapsed-time">
                              Running for {formatElapsedTime(elapsedTime)}
                            </p>
                          </div>
                        ) : (
                          <p
                            className={`text-sm transition-colors duration-300 ${
                              step.isComplete ? "text-slate-500" : "text-slate-400"
                            }`}
                          >
                            {step.description}
                          </p>
                        )}
                      </div>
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
              <span>This usually takes up to 30 seconds</span>
            </div>
          </motion.div>
        </CardContent>
      </Card>
    </div>
  );
}
